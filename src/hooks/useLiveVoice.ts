import { useCallback, useEffect, useRef, useState } from 'react';
import { InteractApiResponse, NpcId, NpcState, WorldState } from '../types/game';
import type { MissionTurnResult } from '../data/mission';

/**
 * Live voice loop (browser side).
 *
 * - Mic → AudioWorklet → 24 kHz PCM16 80 ms frames → WebSocket (/api/voice/live)
 * - The server decides when the player finished talking (deterministic timers +
 *   Gradium VAD + Hydrogen overseer) and streams the character's voice back.
 * - Playback is gapless WebAudio scheduling of PCM chunks as they arrive.
 * - While a character is speaking, no mic audio is sent (no echo loops).
 * - Character voices are Gradium only. If Gradium fails the server sends
 *   tts_failed and the line is shown as text instead.
 */

export type VoicePhase = 'idle' | 'connecting' | 'listening' | 'hearing' | 'thinking' | 'speaking';

export interface MissionVoiceContext {
  beatId: string;
  history: { role: 'player' | 'target'; text: string }[];
  /** re-voice the player's words in this voice before the reply (deepfake, demo) */
  echoVoice?: NpcId;
}

export interface LiveVoiceContext {
  npcId: NpcId;
  worldState?: WorldState;
  npcs?: Record<NpcId, NpcState>;
  /** Operation Kill Chain: the target answers through the mission engine */
  mission?: MissionVoiceContext;
}

/** Whose voice is playing in a mission turn (player echo vs. target reply). */
export type VoiceSpeaker = 'player' | 'target' | null;

export interface LiveVoiceCallbacks {
  getContext: () => LiveVoiceContext;
  onCommitted: (npcId: NpcId, transcript: string) => void;
  onReplyText?: (npcId: NpcId, text: string) => void;
  /** voiceFailed: Gradium could not voice this reply, so it must be shown as text */
  onResult: (npcId: NpcId, transcript: string, data: InteractApiResponse, voiceFailed: boolean) => void;
  /** mission turns deliver their verdict here instead of onResult */
  onMissionResult?: (transcript: string, data: MissionTurnResult, voiceFailed: boolean) => void;
  /**
   * Gradium could not voice a line. `beforeResult` is true for a live turn whose
   * reply has not been applied yet (the flag then also arrives with onResult).
   */
  onVoiceFailed?: (npcId: NpcId, text: string, beforeResult: boolean) => void;
  onError: (message: string) => void;
  onNotice?: (message: string) => void;
}

export interface TurnLatency {
  commitToFirstAudioMs: number | null;
  pauseToCommitMs: number | null;
  overseerCalls: number;
}

const MIC_IDLE_RELEASE_MS = 60_000;

const WORKLET_SOURCE = `
class MicCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 24000;
    this.x = 0;
    this.prev = 0;
    this.out = new Int16Array(1920);
    this.n = 0;
    this.sq = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch || ch.length === 0) return true;
    const len = ch.length;
    let x = this.x;
    while (x <= len - 1) {
      const i = Math.floor(x);
      const f = x - i;
      const a = i < 0 ? this.prev : ch[i];
      const b = ch[Math.min(len - 1, i + 1)];
      let s = a + (b - a) * f;
      s = s > 1 ? 1 : s < -1 ? -1 : s;
      this.sq += s * s;
      this.out[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.n === this.out.length) {
        const rms = Math.sqrt(this.sq / this.n);
        const buf = this.out.buffer.slice(0);
        this.port.postMessage({ pcm: buf, rms }, [buf]);
        this.n = 0;
        this.sq = 0;
      }
      x += this.ratio;
    }
    this.x = x - len;
    this.prev = ch[len - 1];
    return true;
  }
}
registerProcessor('mic-capture', MicCapture);
`;

class PcmPlayer {
  private nextTime = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private streamEnded = false;
  onDrained: (() => void) | null = null;
  /** the queue ran dry mid-stream (more audio for this turn is still coming) */
  onGap: (() => void) | null = null;

  constructor(private readonly ctx: AudioContext) {}

  begin() {
    this.stop();
    this.streamEnded = false;
  }

  enqueue(bytes: ArrayBuffer, sampleRate: number) {
    const samples = new Int16Array(bytes);
    if (samples.length === 0) return;
    const buffer = this.ctx.createBuffer(1, samples.length, sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.ctx.destination);
    // small jitter buffer on the first chunk, then back-to-back
    const startAt = Math.max(this.nextTime, this.ctx.currentTime + 0.04);
    src.start(startAt);
    this.nextTime = startAt + buffer.duration;
    this.sources.add(src);
    src.onended = () => {
      this.sources.delete(src);
      this.checkDrained();
    };
  }

  end() {
    this.streamEnded = true;
    this.checkDrained();
  }

  get busy(): boolean {
    return this.sources.size > 0;
  }

  /** Seconds of already-queued audio still to play. */
  get queuedSeconds(): number {
    return Math.max(0, this.nextTime - this.ctx.currentTime);
  }

  private checkDrained() {
    if (this.streamEnded && !this.busy) {
      this.streamEnded = false;
      this.onDrained?.();
    } else if (!this.busy) {
      this.onGap?.();
    }
  }

  stop() {
    for (const src of this.sources) {
      src.onended = null;
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    this.sources.clear();
    this.nextTime = 0;
    this.streamEnded = false;
  }
}

export function useLiveVoice(callbacks: LiveVoiceCallbacks, muted: boolean) {
  const [phase, setPhaseState] = useState<VoicePhase>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const [partial, setPartial] = useState('');
  const [speakingNpcId, setSpeakingNpcId] = useState<NpcId | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [latency, setLatency] = useState<TurnLatency | null>(null);
  const [segmentSpeaker, setSegmentSpeaker] = useState<VoiceSpeaker>(null);

  const cbRef = useRef(callbacks);
  cbRef.current = callbacks;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const phaseRef = useRef<VoicePhase>('idle');
  const setPhase = useCallback((p: VoicePhase) => {
    phaseRef.current = p;
    setPhaseState(p);
  }, []);

  const wsRef = useRef<WebSocket | null>(null);
  const wsReadyRef = useRef<Promise<WebSocket> | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const playerRef = useRef<PcmPlayer | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nodeRef = useRef<AudioWorkletNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const workletLoadedRef = useRef(false);
  const releaseTimerRef = useRef<number | null>(null);

  const sendingRef = useRef(false);
  const turnIdRef = useRef(0);
  const activeTurnRef = useRef(0);
  const playbackIdRef = useRef(0);
  const playbackRateRef = useRef(24000);
  const turnNpcRef = useRef<NpcId | null>(null);
  const speakJobsRef = useRef(new Map<number, NpcId>());
  /** live turn whose voice failed before its result arrived */
  const voiceFailedTurnRef = useRef(0);
  /** live turn whose result has been applied */
  const resultTurnRef = useRef(0);

  const segmentTimerRef = useRef<number | null>(null);
  /** playback id of a mission turn (it has segments, so silent gaps mean "thinking") */
  const missionPlaybackRef = useRef(0);
  const gapTimerRef = useRef<number | null>(null);

  const finishSpeaking = useCallback(() => {
    setSpeakingNpcId(null);
    if (segmentTimerRef.current) window.clearTimeout(segmentTimerRef.current);
    setSegmentSpeaker(null);
    if (phaseRef.current === 'speaking' || phaseRef.current === 'thinking') setPhase('idle');
  }, [setPhase]);

  const ensureAudio = useCallback(async (): Promise<AudioContext> => {
    if (!ctxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctxRef.current = new Ctx({ latencyHint: 'interactive' });
      const player = new PcmPlayer(ctxRef.current);
      playerRef.current = player;
      player.onDrained = finishSpeaking;
      // Mission turns: the echo finished but the reply is not here yet — show
      // "thinking" instead of a talking avatar over silence (debounced for jitter).
      player.onGap = () => {
        if (missionPlaybackRef.current !== playbackIdRef.current || !playbackIdRef.current) return;
        if (gapTimerRef.current) window.clearTimeout(gapTimerRef.current);
        gapTimerRef.current = window.setTimeout(() => {
          if (player.busy || missionPlaybackRef.current !== playbackIdRef.current) return;
          if (segmentTimerRef.current) window.clearTimeout(segmentTimerRef.current);
          setSegmentSpeaker(null);
          if (phaseRef.current === 'speaking') setPhase('thinking');
        }, 250);
      };
    }
    if (ctxRef.current.state === 'suspended') await ctxRef.current.resume().catch(() => {});
    return ctxRef.current;
  }, [finishSpeaking, setPhase]);

  const releaseMic = useCallback(() => {
    nodeRef.current?.port.close();
    nodeRef.current?.disconnect();
    sourceRef.current?.disconnect();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    nodeRef.current = null;
    sourceRef.current = null;
    streamRef.current = null;
  }, []);

  const scheduleMicRelease = useCallback(() => {
    if (releaseTimerRef.current) window.clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = window.setTimeout(() => {
      if (phaseRef.current === 'idle' || phaseRef.current === 'speaking') releaseMic();
    }, MIC_IDLE_RELEASE_MS);
  }, [releaseMic]);

  const ensureMic = useCallback(async () => {
    const ctx = await ensureAudio();
    if (streamRef.current && nodeRef.current) return;
    if (!workletLoadedRef.current) {
      const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      workletLoadedRef.current = true;
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'mic-capture', { numberOfInputs: 1, numberOfOutputs: 1 });
    node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
      if (!sendingRef.current) return;
      setMicLevel(Math.min(100, Math.round(e.data.rms * 420)));
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(e.data.pcm);
    };
    // route through a muted gain so every browser keeps pulling the worklet
    const sink = ctx.createGain();
    sink.gain.value = 0;
    source.connect(node);
    node.connect(sink);
    sink.connect(ctx.destination);
    streamRef.current = stream;
    sourceRef.current = source;
    nodeRef.current = node;
  }, [ensureAudio]);

  const handleServerMessage = useCallback(
    (msg: Record<string, unknown>) => {
      const turnId = Number(msg.turnId);
      switch (msg.type) {
        case 'speech':
          if (turnId === activeTurnRef.current && phaseRef.current === 'listening') setPhase('hearing');
          break;
        case 'partial':
          if (turnId === activeTurnRef.current) setPartial(String(msg.text || ''));
          break;
        case 'turn_end': {
          if (turnId !== activeTurnRef.current) break;
          sendingRef.current = false;
          setMicLevel(0);
          const npcId = (msg.npcId as NpcId) || turnNpcRef.current || 'jamie';
          turnNpcRef.current = npcId;
          setPartial(String(msg.transcript || ''));
          setPhase('thinking');
          cbRef.current.onCommitted(npcId, String(msg.transcript || ''));
          break;
        }
        case 'no_speech':
          if (turnId !== activeTurnRef.current) break;
          sendingRef.current = false;
          setMicLevel(0);
          setPhase('idle');
          activeTurnRef.current = 0;
          cbRef.current.onNotice?.("Didn't catch that — click the cube and try again.");
          scheduleMicRelease();
          break;
        case 'tts_start':
          if (turnId === activeTurnRef.current || speakJobsRef.current.has(turnId)) {
            playbackIdRef.current = turnId;
            playbackRateRef.current = Number(msg.sampleRate) || 24000;
            playerRef.current?.begin();
          }
          break;
        case 'segment': {
          if (turnId !== playbackIdRef.current) break;
          missionPlaybackRef.current = turnId;
          // flip the speaker when the audio queued before this marker has played out
          const speaker = msg.speaker === 'player' ? 'player' : 'target';
          const delayMs = Math.round((playerRef.current?.queuedSeconds ?? 0) * 1000);
          if (segmentTimerRef.current) window.clearTimeout(segmentTimerRef.current);
          if (delayMs <= 0) setSegmentSpeaker(speaker);
          else segmentTimerRef.current = window.setTimeout(() => setSegmentSpeaker(speaker), delayMs);
          break;
        }
        case 'reply_text':
          if (turnId === activeTurnRef.current) {
            cbRef.current.onReplyText?.(msg.npcId as NpcId, String(msg.text || ''));
          }
          break;
        case 'tts_failed': {
          // Gradium could not voice the line: stop any partial audio and show text instead
          const isJob = speakJobsRef.current.has(turnId);
          const isLive = turnId === activeTurnRef.current;
          if (!isJob && !isLive) break;
          const npc = (msg.npcId as NpcId) || speakJobsRef.current.get(turnId) || turnNpcRef.current;
          speakJobsRef.current.delete(turnId);
          if (turnId === playbackIdRef.current) {
            playerRef.current?.stop();
            playbackIdRef.current = 0;
          }
          setSpeakingNpcId(null);
          if (phaseRef.current === 'speaking' || (isJob && phaseRef.current === 'idle')) setPhase('idle');
          const beforeResult = isLive && resultTurnRef.current !== turnId;
          if (beforeResult) voiceFailedTurnRef.current = turnId;
          if (npc) cbRef.current.onVoiceFailed?.(npc, String(msg.text || ''), beforeResult);
          break;
        }
        case 'tts_end':
          if (turnId === playbackIdRef.current) {
            speakJobsRef.current.delete(turnId);
            playerRef.current?.end();
            if (!playerRef.current?.busy) finishSpeaking();
          }
          break;
        case 'result':
          if (turnId !== activeTurnRef.current) break;
          resultTurnRef.current = turnId;
          if (msg.mission) {
            cbRef.current.onMissionResult?.(
              String(msg.transcript || ''),
              msg.data as MissionTurnResult,
              Boolean(msg.voiceFailed) || voiceFailedTurnRef.current === turnId
            );
            if (mutedRef.current && phaseRef.current === 'thinking') setPhase('idle');
            break;
          }
          cbRef.current.onResult(
            msg.npcId as NpcId,
            String(msg.transcript || ''),
            msg.data as InteractApiResponse,
            voiceFailedTurnRef.current === turnId
          );
          if (mutedRef.current && phaseRef.current === 'thinking') setPhase('idle');
          break;
        case 'metrics':
          setLatency({
            commitToFirstAudioMs: (msg.commitToFirstAudioMs as number | null) ?? null,
            pauseToCommitMs: (msg.pauseToCommitMs as number | null) ?? null,
            overseerCalls: Number(msg.overseerCalls) || 0,
          });
          if (turnId === activeTurnRef.current) {
            activeTurnRef.current = 0;
            if (phaseRef.current === 'thinking') setPhase('idle');
          }
          scheduleMicRelease();
          break;
        case 'error':
          if (turnId && turnId !== activeTurnRef.current && !speakJobsRef.current.has(turnId)) break;
          sendingRef.current = false;
          setMicLevel(0);
          activeTurnRef.current = 0;
          setPhase('idle');
          cbRef.current.onError(String(msg.message || 'Voice pipeline error.'));
          break;
        default:
          break;
      }
    },
    [finishSpeaking, scheduleMicRelease, setPhase]
  );

  const handleServerAudio = useCallback((data: ArrayBuffer) => {
    if (data.byteLength <= 4 || mutedRef.current) return;
    const id = new DataView(data).getUint32(0, true);
    if (id !== playbackIdRef.current) return; // stale audio from a cancelled turn
    const npc = speakJobsRef.current.get(id) || turnNpcRef.current;
    if (npc) setSpeakingNpcId(npc);
    if (phaseRef.current === 'thinking' || phaseRef.current === 'idle') setPhase('speaking');
    playerRef.current?.enqueue(data.slice(4), playbackRateRef.current);
  }, [setPhase]);

  const ensureSocket = useCallback((): Promise<WebSocket> => {
    const existing = wsRef.current;
    if (existing && existing.readyState === WebSocket.OPEN) return Promise.resolve(existing);
    if (wsReadyRef.current && existing && existing.readyState === WebSocket.CONNECTING) return wsReadyRef.current;

    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${window.location.host}/api/voice/live`);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;
    const ready = new Promise<WebSocket>((resolve, reject) => {
      ws.onopen = () => resolve(ws);
      ws.onerror = () => reject(new Error('Could not reach the voice server.'));
    });
    ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
      if (typeof e.data === 'string') {
        try {
          handleServerMessage(JSON.parse(e.data));
        } catch {
          // ignore malformed
        }
      } else {
        handleServerAudio(e.data);
      }
    };
    ws.onclose = () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
        wsReadyRef.current = null;
        if (phaseRef.current !== 'idle' && phaseRef.current !== 'speaking') {
          sendingRef.current = false;
          activeTurnRef.current = 0;
          setPhase('idle');
          cbRef.current.onError('Voice connection dropped — click the cube to reconnect.');
        }
      }
    };
    wsReadyRef.current = ready;
    return ready;
  }, [handleServerAudio, handleServerMessage, setPhase]);

  const stopPlayback = useCallback(() => {
    playerRef.current?.stop();
    playbackIdRef.current = 0;
    setSpeakingNpcId(null);
    if (segmentTimerRef.current) window.clearTimeout(segmentTimerRef.current);
    setSegmentSpeaker(null);
  }, []);

  const startListening = useCallback(async () => {
    setMicError(null);
    setPartial('');
    setPhase('connecting');
    if (releaseTimerRef.current) window.clearTimeout(releaseTimerRef.current);
    try {
      // mic permission + socket in parallel: neither waits for the other
      const [ws] = await Promise.all([ensureSocket(), ensureMic()]);
      const ctx = cbRef.current.getContext();
      const turnId = ++turnIdRef.current;
      activeTurnRef.current = turnId;
      turnNpcRef.current = ctx.npcId;
      ws.send(
        JSON.stringify({
          type: 'start',
          turnId,
          npcId: ctx.npcId,
          worldState: ctx.worldState,
          npcs: ctx.npcs,
          mission: ctx.mission,
          muted: mutedRef.current,
        })
      );
      sendingRef.current = true;
      setPhase('listening');
    } catch (err) {
      sendingRef.current = false;
      setPhase('idle');
      const message =
        err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError')
          ? 'Microphone access denied. Allow mic permissions to talk to the bank staff.'
          : err instanceof Error
            ? err.message
            : 'Could not start listening.';
      setMicError(message);
    }
  }, [ensureMic, ensureSocket, setPhase]);

  /** The cube: idle → listen; listening → send now; speaking → interrupt and listen. */
  const toggle = useCallback(async () => {
    const p = phaseRef.current;
    if (p === 'connecting' || p === 'thinking') return;
    if (p === 'listening' || p === 'hearing') {
      sendingRef.current = false;
      setMicLevel(0);
      wsRef.current?.send(JSON.stringify({ type: 'commit' }));
      return;
    }
    if (p === 'speaking') {
      stopPlayback();
      wsRef.current?.send(JSON.stringify({ type: 'cancel' }));
    }
    await startListening();
  }, [startListening, stopPlayback]);

  /**
   * Scripted turn (mission demo mode): send a line as if it had been spoken.
   * No mic; the server voices it (echoVoice) and then the target's reply.
   */
  const say = useCallback(
    async (text: string): Promise<boolean> => {
      const p = phaseRef.current;
      if (!text.trim() || p !== 'idle') return false;
      setPartial('');
      setPhase('connecting');
      try {
        await ensureAudio();
        const ws = await ensureSocket();
        const ctx = cbRef.current.getContext();
        if (!ctx.mission) throw new Error('Scripted turns are mission-only.');
        stopPlayback();
        const turnId = ++turnIdRef.current;
        activeTurnRef.current = turnId;
        turnNpcRef.current = ctx.npcId;
        ws.send(
          JSON.stringify({
            type: 'start',
            turnId,
            npcId: ctx.npcId,
            mission: { ...ctx.mission, text },
            muted: mutedRef.current,
          })
        );
        setPhase('thinking');
        return true;
      } catch (err) {
        setPhase('idle');
        cbRef.current.onError(err instanceof Error ? err.message : 'Could not reach the voice server.');
        return false;
      }
    },
    [ensureAudio, ensureSocket, setPhase, stopPlayback]
  );

  const cancel = useCallback(() => {
    sendingRef.current = false;
    activeTurnRef.current = 0;
    setMicLevel(0);
    stopPlayback();
    if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(JSON.stringify({ type: 'cancel' }));
    setPhase('idle');
  }, [setPhase, stopPlayback]);

  /**
   * Speak a line in a character's Gradium voice (replay, greetings, scripted lines).
   * Resolves false if the voice socket is unreachable; a Gradium failure after
   * that arrives as onVoiceFailed.
   */
  const speak = useCallback(
    async (npcId: NpcId, text: string): Promise<boolean> => {
      if (mutedRef.current || !text.trim()) return false;
      // never steal the playback channel from a live turn (skip, don't fall back)
      const p = phaseRef.current;
      if (p === 'listening' || p === 'hearing' || p === 'connecting' || p === 'thinking') return true;
      try {
        await ensureAudio();
        const ws = await ensureSocket();
        stopPlayback();
        const id = ++turnIdRef.current;
        speakJobsRef.current.set(id, npcId);
        playbackIdRef.current = id;
        setSpeakingNpcId(npcId);
        ws.send(JSON.stringify({ type: 'speak', turnId: id, npcId, text }));
        return true;
      } catch {
        return false;
      }
    },
    [ensureAudio, ensureSocket, stopPlayback]
  );

  const setTarget = useCallback((npcId: NpcId) => {
    if (phaseRef.current === 'listening' || phaseRef.current === 'hearing') {
      turnNpcRef.current = npcId;
      wsRef.current?.send(JSON.stringify({ type: 'target', npcId }));
    }
  }, []);

  useEffect(() => {
    if (muted) stopPlayback();
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'mute', muted }));
    }
  }, [muted, stopPlayback]);

  useEffect(
    () => () => {
      if (releaseTimerRef.current) window.clearTimeout(releaseTimerRef.current);
      releaseMic();
      wsRef.current?.close();
      void ctxRef.current?.close();
    },
    [releaseMic]
  );

  return {
    phase,
    micLevel,
    partial,
    speakingNpcId,
    micError,
    latency,
    clearMicError: () => setMicError(null),
    toggle,
    cancel,
    say,
    segmentSpeaker,
    speak,
    setTarget,
  };
}
