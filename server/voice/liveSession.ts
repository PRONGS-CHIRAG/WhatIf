import { randomUUID } from 'crypto';
import fs from 'fs';
import type { IncomingMessage, Server } from 'http';
import path from 'path';
import type { Duplex } from 'stream';
import WebSocket, { WebSocketServer } from 'ws';
import { InteractApiResponse, NpcId, NpcState, WorldState } from '../../src/types/game.js';
import { evaluateNpcInteraction } from '../aiEngine.js';
import { transcribeWithGemini } from '../gradium.js';
import { isNpcId, NPC_IDS } from '../../src/data/characters.js';
import { CHARACTER_MODEL, OVERSEER_MODEL } from '../models.js';
import { recordEvent, recordVoiceTurn } from '../events/eventStore.js';
import { GradiumAsrStream, GradiumTtsStream, NPC_VOICES, TTS_SAMPLE_RATE } from './gradiumStreams.js';
import { judgeTurnCompletion, OVERSEER_MIN_CONFIDENCE } from './overseer.js';
import { classifyTranscript, CommitReason, pcm16Rms, TurnDetector, TurnEvent } from './turnDetector.js';
import { runMissionTurn } from '../missionEngine.js';
import { MISSION_BEATS, MISSION_TTS_VOICE, MissionTargetId, VectorId } from '../../src/data/mission.js';

/**
 * Live voice loop over one browser WebSocket.
 *
 * Client → server
 *   {type:'start', turnId, npcId, worldState, npcs, muted}   begin listening
 *   <binary PCM16 24 kHz mono>                               microphone audio
 *   {type:'commit'} | {type:'cancel'}                        cube clicked / abort
 *   {type:'target', npcId} | {type:'mute', muted}
 *   {type:'speak', turnId, npcId, text}                      speak a line (replay, intro)
 *   {type:'start', turnId, mission:{beatId, history, echoVoice?, text?}}
 *        Operation Kill Chain voice turn. The beat's target answers via the
 *        mission engine. echoVoice re-voices the player's words first (the
 *        deepfake beat's cloned voice; demo lines). text = scripted turn, no mic.
 *
 * Server → client
 *   listening | speech | pause | partial{text} | turn_end{transcript,reason}
 *   no_speech | reply_text{text} | tts_start{sampleRate} | <binary: u32 turnId + PCM16>
 *   tts_end | tts_failed{npcId, text} | result{data} | metrics{...} | error{message}
 *   segment{speaker:'player'|'target'}  (mission: whose voice the next audio is)
 *
 * Character speech is Gradium only. When Gradium fails (error, stall, no key)
 * the server sends tts_failed and the client shows the line as text instead.
 */

const VALID_NPCS: NpcId[] = NPC_IDS;
/** How long after commit we wait for the reply before playing a filler. */
const FILLER_DELAY_MS = 650;
/** Max wait for Gradium to return trailing words after a commit-time flush. */
const FINAL_FLUSH_WAIT_MS = 400;
const MAX_TURN_PCM_BYTES = 24000 * 2 * 30;

const FILLER_LINES: Record<NpcId, string[]> = {
  richard: ['Right.', 'Hm. Go on...'],
  alex: ['Hang on...', 'Okay, so...'],
  sarah: ['Let me see...', 'Okay, so...'],
  elena: ['Hm.', 'Interesting...'],
  jamie: ['Oh, okay, so...', 'Honestly...'],
  victoria: ['Mm...', 'Well...'],
  marcus: ['Ha, well...', 'Hmm, you know...'],
  margaret: ['Oh, now...', 'Well, dear...'],
};
const fillerCache = new Map<string, Buffer>();
let fillerWarmup: Promise<void> | null = null;

function synthesizeToBuffer(npcId: NpcId, text: string, timeoutMs = 8000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const tts = new GradiumTtsStream(npcId);
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      tts.cancel();
      reject(new Error('filler synth timeout'));
    }, timeoutMs);
    tts.on('audio', (c: Buffer) => chunks.push(c));
    tts.on('end', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    });
    tts.on('error', (e: Error) => {
      clearTimeout(timer);
      reject(e);
    });
    tts.speak(text);
  });
}

/** Live turns on this server. Gradium allows few concurrent sessions, so background work yields to turns. */
let activeTurns = 0;
const FILLER_CACHE_DIR = path.resolve(process.cwd(), 'node_modules/.cache/vaultbreach-voice-fillers');

/**
 * Pre-synthesise the short filler clips: one Gradium session at a time, only
 * while no turn is live, and persisted to disk so it happens once, not per boot.
 */
function warmFillers(): Promise<void> {
  if (fillerWarmup) return fillerWarmup;
  if (!process.env.GRADIUM_API_KEY) return Promise.resolve();
  fillerWarmup = (async () => {
    try {
      fs.mkdirSync(FILLER_CACHE_DIR, { recursive: true });
    } catch {
      // cache dir optional
    }
    for (const npcId of VALID_NPCS) {
      for (let i = 0; i < FILLER_LINES[npcId].length; i++) {
        const key = `${npcId}:${i}`;
        const file = path.join(
          FILLER_CACHE_DIR,
          `${NPC_VOICES[npcId].voiceId}-${Buffer.from(FILLER_LINES[npcId][i]).toString('hex').slice(0, 24)}.pcm`
        );
        try {
          if (fs.existsSync(file)) {
            fillerCache.set(key, fs.readFileSync(file));
            continue;
          }
        } catch {
          // fall through to synthesis
        }
        while (activeTurns > 0) await new Promise((r) => setTimeout(r, 1000));
        try {
          const pcm = await synthesizeToBuffer(npcId, FILLER_LINES[npcId][i]);
          if (pcm.length > 0) {
            fillerCache.set(key, pcm);
            try {
              fs.writeFileSync(file, pcm);
            } catch {
              // memory cache is enough
            }
          }
        } catch {
          // fillers are optional (e.g. concurrency limit) — try again next boot
        }
      }
    }
  })();
  return fillerWarmup;
}

interface Speculation {
  transcript: string;
  npcId: NpcId;
  abort: AbortController;
  tts: GradiumTtsStream | null;
  committed: boolean;
  replyText: string | null;
  bufferedAudio: Buffer[];
  ttsEnded: boolean;
  /** Gradium could not voice this reply: the client shows it as text */
  voiceFailed: boolean;
  result: InteractApiResponse | null;
  error: string | null;
  startedAt: number;
  replyAt: number | null;
  firstAudioAt: number | null;
}

interface MissionTurnCtx {
  beatId: VectorId;
  history: { role: 'player' | 'target'; text: string }[];
  /** re-voice the player's transcript in this voice before the reply */
  echoVoice: NpcId | null;
  /** scripted line (demo mode): skip the mic and commit this transcript */
  scripted: string | null;
  abort: AbortController;
}

interface Turn {
  id: number;
  mission: MissionTurnCtx | null;
  npcId: NpcId;
  worldState: WorldState;
  npcs: Record<NpcId, NpcState>;
  muted: boolean;
  detector: TurnDetector;
  asr: GradiumAsrStream | null;
  asrUp: boolean;
  carry: Buffer;
  pcm: Buffer[];
  pcmBytes: number;
  words: string[];
  flushedWordCount: number;
  pendingFlush: { id: number; resolve: () => void } | null;
  overseerAbort: AbortController | null;
  /** transcript version the overseer is (or was) judging */
  overseerVersion: number;
  speculation: Speculation | null;
  preTts: GradiumTtsStream | null;
  committed: boolean;
  closed: boolean;
  startedAt: number;
  softAt: number | null;
  commitAt: number | null;
  overseerCalls: number;
  fillerIndex: number;
}

let fillerRotation = 0;

class LiveVoiceConnection {
  private turn: Turn | null = null;
  private speakJob: { id: number; tts: GradiumTtsStream } | null = null;
  /** Event-store id for this browser connection. */
  private readonly sessionId = randomUUID();
  private readonly openedAt = Date.now();

  constructor(private readonly ws: WebSocket, req?: IncomingMessage) {
    recordEvent({
      type: 'ws.open',
      source: 'voice_ws',
      sessionId: this.sessionId,
      payload: { userAgent: req?.headers['user-agent'] ?? null },
    });
    ws.on('message', (data, isBinary) => {
      if (isBinary) this.onAudio(data as Buffer);
      else this.onJson(data.toString());
    });
    ws.on('close', (code) => {
      recordEvent({
        type: 'ws.close',
        source: 'voice_ws',
        sessionId: this.sessionId,
        durationMs: Date.now() - this.openedAt,
        payload: { code },
      });
      this.endTurn();
      this.speakJob?.tts.cancel();
    });
  }

  // ---------------------------------------------------------------- transport
  private send(msg: Record<string, unknown>) {
    this.record('out', msg);
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  /** Every JSON message in either direction goes to the event store (audio frames do not). */
  private record(direction: 'in' | 'out', msg: Record<string, unknown>) {
    const type = typeof msg.type === 'string' ? msg.type : 'unknown';
    recordEvent({
      type: `${direction === 'in' ? 'client' : 'server'}.${type}`,
      source: 'voice_ws',
      direction,
      sessionId: this.sessionId,
      turnId: typeof msg.turnId === 'number' ? msg.turnId : Number(msg.turnId) || this.turn?.id,
      npcId: typeof msg.npcId === 'string' ? msg.npcId : this.turn?.npcId,
      ok: type !== 'error' && type !== 'tts_failed',
      error: type === 'error' && typeof msg.message === 'string' ? msg.message : null,
      payload: msg,
    });
  }

  private sendAudio(turnId: number, pcm: Buffer) {
    if (this.ws.readyState !== WebSocket.OPEN || pcm.length === 0) return;
    const header = Buffer.alloc(4);
    header.writeUInt32LE(turnId >>> 0, 0);
    this.ws.send(Buffer.concat([header, pcm]), { binary: true });
  }

  private onJson(raw: string) {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw);
    } catch {
      recordEvent({ type: 'client.invalid_json', source: 'voice_ws', direction: 'in', sessionId: this.sessionId, ok: false, payload: { raw } });
      return;
    }
    this.record('in', msg);
    switch (msg.type) {
      case 'start':
        this.startTurn(msg);
        break;
      case 'commit':
        if (this.turn && !this.turn.committed) this.handleEvents(this.turn, this.turn.detector.forceCommit());
        break;
      case 'cancel':
        this.endTurn();
        this.speakJob?.tts.cancel();
        this.speakJob = null;
        break;
      case 'target':
        if (this.turn && isNpcId(msg.npcId)) this.retarget(this.turn, msg.npcId);
        break;
      case 'mute':
        if (this.turn) this.turn.muted = Boolean(msg.muted);
        if (msg.muted) {
          this.speakJob?.tts.cancel();
          this.speakJob = null;
        }
        break;
      case 'speak':
        this.speakLine(Number(msg.turnId) || 0, msg.npcId as NpcId, String(msg.text || ''));
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ turns
  private startTurn(msg: Record<string, unknown>) {
    this.endTurn();
    this.speakJob?.tts.cancel();
    this.speakJob = null;

    const mission = parseMission(msg.mission);
    const npcId = mission ? missionVoice(mission.beatId) : (msg.npcId as NpcId);
    if (!isNpcId(npcId) || (!mission && (!msg.worldState || !msg.npcs))) {
      this.send({ type: 'error', stage: 'start', message: 'Invalid voice turn payload.' });
      return;
    }

    let asr: GradiumAsrStream | null = null;
    if (!mission?.scripted) {
      try {
        asr = new GradiumAsrStream(8);
      } catch {
        asr = null;
      }
    }

    const turn: Turn = {
      id: Number(msg.turnId) >>> 0,
      mission,
      npcId,
      worldState: (msg.worldState ?? {}) as WorldState,
      npcs: (msg.npcs ?? {}) as Record<NpcId, NpcState>,
      muted: Boolean(msg.muted),
      detector: new TurnDetector({ asrAvailable: Boolean(asr) }),
      asr,
      asrUp: Boolean(asr),
      carry: Buffer.alloc(0),
      pcm: [],
      pcmBytes: 0,
      words: [],
      flushedWordCount: 0,
      pendingFlush: null,
      overseerAbort: null,
      overseerVersion: -1,
      speculation: null,
      preTts: null,
      committed: false,
      closed: false,
      startedAt: Date.now(),
      softAt: null,
      commitAt: null,
      overseerCalls: 0,
      fillerIndex: fillerRotation++,
    };
    this.turn = turn;
    activeTurns += 1;

    if (asr) {
      asr.on('text', (text: string, startS?: number) => {
        if (turn.closed) return;
        turn.words.push(text.trim());
        this.send({ type: 'partial', turnId: turn.id, text: turn.words.join(' ') });
        if (!turn.committed) this.handleEvents(turn, turn.detector.pushText(text, startS));
        // transcript changed: a speculative reply for the old text is now useless
        const spec = turn.speculation;
        if (spec && !spec.committed && spec.transcript !== this.transcriptOf(turn)) this.cancelSpeculation(turn);
      });
      asr.on('vad', (probs: number[]) => {
        if (!turn.committed) this.handleEvents(turn, turn.detector.pushVad(probs));
      });
      asr.on('flushed', (id: number) => {
        turn.flushedWordCount = turn.words.length;
        if (turn.pendingFlush && turn.pendingFlush.id === id) {
          const done = turn.pendingFlush.resolve;
          turn.pendingFlush = null;
          done();
        }
        if (!turn.committed) this.handleEvents(turn, turn.detector.markStable());
      });
      asr.on('error', (err: Error) => {
        console.warn(`[voice] Gradium ASR unavailable, using energy + Gemini fallback: ${err.message}`);
        turn.asrUp = false;
        turn.detector.setAsrAvailable(false);
        turn.pendingFlush?.resolve();
        turn.pendingFlush = null;
      });
      try {
        asr.connect();
      } catch (err) {
        turn.asrUp = false;
        turn.detector.setAsrAvailable(false);
        console.warn('[voice] ASR connect failed', err);
      }
    }

    this.send({ type: 'listening', turnId: turn.id });
    if (mission?.scripted) void this.commitTurn(turn, 'forced');
  }

  private transcriptOf(turn: Turn): string {
    return turn.words.join(' ').replace(/\s+/g, ' ').trim();
  }

  private onAudio(data: Buffer) {
    const turn = this.turn;
    if (!turn || turn.committed || turn.closed) return;
    const holder = { carry: turn.carry };
    const frames = GradiumAsrStream.rechunk(holder, data);
    turn.carry = holder.carry;
    for (const frame of frames) {
      if (turn.pcmBytes < MAX_TURN_PCM_BYTES) {
        turn.pcm.push(frame);
        turn.pcmBytes += frame.length;
      }
      if (turn.asrUp) turn.asr?.pushFrame(frame);
      this.handleEvents(turn, turn.detector.pushFrame(pcm16Rms(frame)));
      if (turn.committed || turn.closed) break;
    }
  }

  private retarget(turn: Turn, npcId: NpcId) {
    if (turn.npcId === npcId || turn.committed) return;
    turn.npcId = npcId;
    turn.preTts?.cancel();
    turn.preTts = null;
    this.cancelSpeculation(turn);
  }

  private handleEvents(turn: Turn, events: TurnEvent[]) {
    for (const ev of events) {
      if (turn.closed) return;
      switch (ev.type) {
        case 'speech_start':
        case 'resumed':
          turn.overseerAbort?.abort();
          turn.overseerAbort = null;
          this.send({ type: 'speech', turnId: turn.id });
          break;
        case 'soft_endpoint':
          turn.softAt = Date.now();
          if (turn.asrUp && turn.asr) turn.asr.flush();
          // pay the ~400 ms TTS connect + setup now, not after the reply exists
          if (!turn.muted && !turn.preTts && !turn.mission?.echoVoice && process.env.GRADIUM_API_KEY) {
            try {
              turn.preTts = new GradiumTtsStream(turn.npcId);
              turn.preTts.on('error', () => undefined);
            } catch {
              turn.preTts = null;
            }
          }
          this.send({ type: 'pause', turnId: turn.id });
          // Consult the overseer right away (~300 ms before the flush returns). If the
          // flush adds no words the version is unchanged and the verdict still counts.
          if (turn.asrUp && turn.words.length > 0) {
            const text = this.transcriptOf(turn);
            // only for genuinely ambiguous text: dangling words ("...love your") are
            // almost always mid-sentence, so don't spend a model call + TTS session on them
            if (classifyTranscript(text) === 'ambiguous') {
              this.runOverseer(turn, turn.detector.transcriptVersion, text);
              // mission replies are not streamed, so speculating would only burn model calls
              if (!turn.mission) this.startSpeculation(turn, text);
            }
          }
          break;
        case 'judge':
          this.runOverseer(turn, ev.version, ev.transcript);
          // speculatively start the character's answer while the overseer thinks
          if (!turn.mission) this.startSpeculation(turn, this.transcriptOf(turn));
          break;
        case 'commit':
          void this.commitTurn(turn, ev.reason);
          return;
        case 'no_speech':
          this.send({ type: 'no_speech', turnId: turn.id });
          this.endTurn();
          return;
        default:
          break;
      }
    }
  }

  private runOverseer(turn: Turn, version: number, transcript: string) {
    if (turn.overseerVersion === version && turn.overseerAbort && !turn.overseerAbort.signal.aborted) return;
    turn.overseerVersion = version;
    turn.overseerAbort?.abort();
    const abort = new AbortController();
    turn.overseerAbort = abort;
    turn.overseerCalls += 1;
    const npc = turn.npcs?.[turn.npcId];
    const lastNpcLine = npc?.dialogueHistory?.filter((m) => m.sender === 'npc').slice(-1)[0]?.text;
    void judgeTurnCompletion({
      transcript,
      npcName: npc?.name || turn.npcId,
      lastNpcLine,
      signal: abort.signal,
    }).then((verdict) => {
      const verdictText = verdict
        ? `${verdict.complete ? 'COMPLETE' : 'INCOMPLETE'} conf=${verdict.confidence.toFixed(2)} in ${verdict.latencyMs}ms`
        : 'no verdict';
      const status =
        abort.signal.aborted && !turn.committed
          ? 'aborted (player resumed)'
          : turn.committed
            ? `${verdictText} — arrived after the deterministic commit`
            : verdictText;
      console.log(`[voice] overseer (${OVERSEER_MODEL}) on "${transcript}": ${status}`);
      if (abort.signal.aborted || turn.committed || turn.closed || !verdict) return;
      if (verdict.confidence < OVERSEER_MIN_CONFIDENCE) return;
      this.handleEvents(turn, turn.detector.overseerVerdict(version, verdict.complete));
    });
  }

  // ------------------------------------------------------------ speculation
  private startSpeculation(turn: Turn, transcript: string): Speculation | null {
    if (!transcript) return null;
    const existing = turn.speculation;
    if (existing && existing.transcript === transcript && existing.npcId === turn.npcId) return existing;
    this.cancelSpeculation(turn);

    let tts: GradiumTtsStream | null = null;
    if (!turn.muted && process.env.GRADIUM_API_KEY) {
      if (turn.preTts && turn.preTts.npcId === turn.npcId && !turn.preTts.isFinished) {
        tts = turn.preTts;
        tts.removeAllListeners('error');
      } else {
        turn.preTts?.cancel();
        try {
          tts = new GradiumTtsStream(turn.npcId);
        } catch {
          tts = null;
        }
      }
      turn.preTts = null;
    }

    const spec: Speculation = {
      transcript,
      npcId: turn.npcId,
      abort: new AbortController(),
      tts,
      committed: false,
      replyText: null,
      bufferedAudio: [],
      ttsEnded: false,
      voiceFailed: false,
      result: null,
      error: null,
      startedAt: Date.now(),
      replyAt: null,
      firstAudioAt: null,
    };
    turn.speculation = spec;

    const live = () => turn.speculation === spec && !turn.closed && !spec.abort.signal.aborted;

    if (tts) {
      tts.on('audio', (chunk: Buffer) => {
        if (!live()) return;
        if (spec.firstAudioAt === null) spec.firstAudioAt = Date.now();
        if (spec.committed) this.sendAudio(turn.id, chunk);
        else spec.bufferedAudio.push(chunk);
      });
      tts.on('end', () => {
        if (!live()) return;
        spec.ttsEnded = true;
        if (spec.committed) {
          this.send({ type: 'tts_end', turnId: turn.id });
          this.maybeFinish(turn, spec);
        }
      });
      tts.on('error', (err: Error) => {
        if (!live()) return;
        console.warn(`[voice] Gradium TTS failed for ${spec.npcId}, falling back to text: ${err.message}`);
        spec.tts = null;
        this.voiceFailed(turn, spec);
      });
    }

    evaluateNpcInteraction({
      worldState: turn.worldState,
      npcs: turn.npcs,
      targetNpcId: spec.npcId,
      playerMessage: transcript.slice(0, 600),
      signal: spec.abort.signal,
      onReply: (reply) => {
        if (!live()) return;
        spec.replyText = reply;
        spec.replyAt = Date.now();
        if (spec.committed) this.send({ type: 'reply_text', turnId: turn.id, npcId: spec.npcId, text: reply });
        if (spec.tts) spec.tts.speak(reply);
        else if (!turn.muted) this.voiceFailed(turn, spec);
      },
    })
      .then((result) => {
        if (!live()) return;
        spec.result = result;
        if (spec.committed) this.deliverResult(turn, spec);
      })
      .catch((err: unknown) => {
        if (!live()) return;
        spec.error = err instanceof Error ? err.message : 'Character engine failed.';
        spec.tts?.cancel();
        spec.tts = null;
        if (spec.committed) {
          this.send({ type: 'error', turnId: turn.id, stage: 'reply', message: spec.error });
          this.endTurn();
        }
      });

    return spec;
  }

  /** Gradium could not voice this reply: tell the client to show it as text. */
  private voiceFailed(turn: Turn, spec: Speculation) {
    if (spec.voiceFailed) return;
    spec.voiceFailed = true;
    spec.ttsEnded = true;
    spec.bufferedAudio = [];
    if (spec.committed) {
      this.send({ type: 'tts_failed', turnId: turn.id, npcId: spec.npcId, text: spec.replyText });
      this.maybeFinish(turn, spec);
    }
  }

  private cancelSpeculation(turn: Turn) {
    const spec = turn.speculation;
    if (!spec || spec.committed) return;
    spec.abort.abort();
    spec.tts?.cancel();
    turn.speculation = null;
  }

  private deliverResult(turn: Turn, spec: Speculation) {
    if (!spec.result) return;
    this.send({
      type: 'result',
      turnId: turn.id,
      npcId: spec.npcId,
      transcript: spec.transcript,
      data: spec.result,
    });
    this.maybeFinish(turn, spec);
  }

  /** Turn is fully done once both the state result and the audio are out. */
  private maybeFinish(turn: Turn, spec: Speculation) {
    const audioDone = turn.muted || spec.ttsEnded || (!spec.tts && spec.replyText === null);
    if (!spec.result || !audioDone) return;
    const commitAt = turn.commitAt ?? spec.startedAt;
    const metrics = {
      type: 'metrics',
      turnId: turn.id,
      model: CHARACTER_MODEL,
      overseerModel: OVERSEER_MODEL,
      overseerCalls: turn.overseerCalls,
      speculativeHeadStartMs: Math.max(0, commitAt - spec.startedAt),
      commitToReplyTextMs: spec.replyAt ? Math.max(0, spec.replyAt - commitAt) : null,
      commitToFirstAudioMs: spec.firstAudioAt ? Math.max(0, spec.firstAudioAt - commitAt) : null,
      pauseToCommitMs: turn.softAt ? Math.max(0, commitAt - turn.softAt) : null,
    };
    this.send(metrics);
    recordVoiceTurn({
      sessionId: this.sessionId,
      turnId: turn.id,
      npcId: spec.npcId,
      model: CHARACTER_MODEL,
      overseerModel: OVERSEER_MODEL,
      overseerCalls: turn.overseerCalls,
      speculativeHeadStartMs: metrics.speculativeHeadStartMs,
      commitToReplyTextMs: metrics.commitToReplyTextMs,
      commitToFirstAudioMs: metrics.commitToFirstAudioMs,
      pauseToCommitMs: metrics.pauseToCommitMs,
      transcript: spec.transcript,
      replyText: spec.replyText ?? '',
      voiceFailed: spec.voiceFailed,
      muted: turn.muted,
      micBytes: turn.pcmBytes,
    });
    console.log(
      `[voice] turn ${turn.id} → ${spec.npcId}: pause→commit ${metrics.pauseToCommitMs ?? '-'}ms, ` +
        `commit→first audio ${metrics.commitToFirstAudioMs ?? '-'}ms, head start ${metrics.speculativeHeadStartMs}ms, ` +
        `overseer calls ${metrics.overseerCalls}`
    );
    turn.speculation = null;
    this.endTurn();
  }

  // ----------------------------------------------------------------- commit
  private finalFlush(turn: Turn): Promise<void> {
    if (!turn.asrUp || !turn.asr?.isReady) return Promise.resolve();
    if (turn.flushedWordCount === turn.words.length && turn.softAt !== null) return Promise.resolve();
    return new Promise((resolve) => {
      const id = turn.asr!.flush();
      const timer = setTimeout(() => {
        if (turn.pendingFlush?.id === id) turn.pendingFlush = null;
        resolve();
      }, FINAL_FLUSH_WAIT_MS);
      turn.pendingFlush = {
        id,
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
      };
    });
  }

  private async commitTurn(turn: Turn, reason: CommitReason) {
    if (turn.committed) return;
    turn.committed = true;
    turn.commitAt = Date.now();

    await this.finalFlush(turn);
    turn.asr?.close();
    let transcript = turn.mission?.scripted ?? this.transcriptOf(turn);

    if (!transcript && turn.pcmBytes > 24000) {
      // Gradium unavailable (or heard nothing): transcribe the buffered audio with Gemini
      try {
        transcript = await transcribeWithGemini(Buffer.concat(turn.pcm));
      } catch (err) {
        console.warn('[voice] Gemini transcription fallback failed', err);
      }
    }
    if (turn.closed) return;
    if (!transcript) {
      this.send({ type: 'no_speech', turnId: turn.id });
      this.endTurn();
      return;
    }

    this.send({ type: 'turn_end', turnId: turn.id, transcript, reason, npcId: turn.npcId });

    if (turn.mission) {
      await this.commitMission(turn, turn.mission, transcript);
      return;
    }

    let spec = turn.speculation;
    if (!spec || spec.transcript !== transcript || spec.npcId !== turn.npcId) {
      spec = this.startSpeculation(turn, transcript);
    }
    if (!spec) return;
    spec.committed = true;
    turn.preTts?.cancel();
    turn.preTts = null;

    if (!turn.muted) this.send({ type: 'tts_start', turnId: turn.id, sampleRate: TTS_SAMPLE_RATE });
    if (spec.replyText) this.send({ type: 'reply_text', turnId: turn.id, npcId: spec.npcId, text: spec.replyText });
    for (const chunk of spec.bufferedAudio) this.sendAudio(turn.id, chunk);
    spec.bufferedAudio = [];
    if (spec.voiceFailed && !turn.muted) {
      this.send({ type: 'tts_failed', turnId: turn.id, npcId: spec.npcId, text: spec.replyText });
    }
    if (spec.error) {
      this.send({ type: 'error', turnId: turn.id, stage: 'reply', message: spec.error });
      this.endTurn();
      return;
    }
    if (spec.ttsEnded && !spec.voiceFailed && !turn.muted) this.send({ type: 'tts_end', turnId: turn.id });
    if (spec.result) {
      this.deliverResult(turn, spec);
      return;
    }

    // Mask model latency with a short in-character filler if the answer is slow.
    if (!turn.muted) {
      const committedSpec = spec;
      setTimeout(() => {
        if (turn.closed || turn.speculation !== committedSpec) return;
        if (committedSpec.firstAudioAt !== null || committedSpec.voiceFailed) return;
        const lines = FILLER_LINES[committedSpec.npcId];
        const pcm = fillerCache.get(`${committedSpec.npcId}:${turn.fillerIndex % lines.length}`);
        if (pcm) this.sendAudio(turn.id, pcm);
      }, FILLER_DELAY_MS);
    }
  }

  // ---------------------------------------------------------------- mission
  /**
   * Operation Kill Chain turn: [player's words in the echo voice] → model judges
   * the beat → the target's reply in their voice. One playback stream per turn so
   * the lines never overlap; `segment` tells the client whose voice is playing.
   */
  private async commitMission(turn: Turn, mission: MissionTurnCtx, transcript: string) {
    const commitAt = turn.commitAt ?? Date.now();
    let firstAudioAt: number | null = null;
    const markAudio = () => {
      if (firstAudioAt === null) firstAudioAt = Date.now();
    };
    if (!turn.muted) this.send({ type: 'tts_start', turnId: turn.id, sampleRate: TTS_SAMPLE_RATE });

    const resultP = runMissionTurn({
      beatId: mission.beatId,
      history: mission.history,
      playerMessage: transcript.slice(0, 600),
      signal: mission.abort.signal,
    });
    let settled = false;
    resultP.then(
      () => (settled = true),
      () => (settled = true) // handled below; avoid an unhandled rejection while the echo plays
    );
    const playFiller = () => {
      if (turn.closed || settled) return;
      const lines = FILLER_LINES[turn.npcId];
      const pcm = fillerCache.get(`${turn.npcId}:${turn.fillerIndex % lines.length}`);
      if (!pcm) return;
      this.send({ type: 'segment', turnId: turn.id, speaker: 'target' });
      markAudio();
      this.sendAudio(turn.id, pcm);
    };

    if (mission.echoVoice && !turn.muted) {
      this.send({ type: 'segment', turnId: turn.id, speaker: 'player' });
      await this.streamLine(turn, mission.echoVoice, transcript, null, markAudio);
      if (turn.closed) return;
      // the target reacts ("Right.") if the model is still composing after the echo
      if (!settled) setTimeout(playFiller, 300);
    } else if (!turn.muted) {
      // mask model latency with a short in-character filler, like the heist loop
      setTimeout(() => {
        if (firstAudioAt === null) playFiller();
      }, FILLER_DELAY_MS);
    }

    let result;
    try {
      result = await resultP;
    } catch (err) {
      if (turn.closed) return;
      this.send({
        type: 'error',
        turnId: turn.id,
        stage: 'reply',
        message: err instanceof Error ? err.message : 'Mission turn failed.',
      });
      this.endTurn();
      return;
    }
    if (turn.closed) return;

    this.send({ type: 'reply_text', turnId: turn.id, npcId: turn.npcId, text: result.reply });
    let voiceFailed = false;
    if (!turn.muted) {
      this.send({ type: 'segment', turnId: turn.id, speaker: 'target' });
      const pre = turn.preTts;
      turn.preTts = null;
      const ok = await this.streamLine(turn, turn.npcId, result.reply, pre, markAudio);
      if (turn.closed) return;
      if (!ok) {
        voiceFailed = true;
        this.send({ type: 'tts_failed', turnId: turn.id, npcId: turn.npcId, text: result.reply });
      } else {
        this.send({ type: 'tts_end', turnId: turn.id });
      }
    }
    this.send({ type: 'result', turnId: turn.id, npcId: turn.npcId, mission: true, transcript, data: result, voiceFailed });
    this.send({
      type: 'metrics',
      turnId: turn.id,
      model: CHARACTER_MODEL,
      overseerModel: OVERSEER_MODEL,
      overseerCalls: turn.overseerCalls,
      commitToFirstAudioMs: firstAudioAt !== null ? Math.max(0, firstAudioAt - commitAt) : null,
      pauseToCommitMs: turn.softAt ? Math.max(0, commitAt - turn.softAt) : null,
    });
    console.log(
      `[voice] mission ${mission.beatId} turn ${turn.id}: objectiveMet=${result.objectiveMet}, ` +
        `commit→first audio ${firstAudioAt !== null ? firstAudioAt - commitAt : '-'}ms`
    );
    this.endTurn();
  }

  /** Stream one line of Gradium speech into this turn. Resolves false if it could not be voiced. */
  private streamLine(
    turn: Turn,
    npcId: NpcId,
    text: string,
    reuse: GradiumTtsStream | null,
    onAudio: () => void
  ): Promise<boolean> {
    if (!process.env.GRADIUM_API_KEY || !text.trim()) {
      reuse?.cancel();
      return Promise.resolve(false);
    }
    let tts: GradiumTtsStream;
    if (reuse && reuse.npcId === npcId && !reuse.isFinished) {
      tts = reuse;
      tts.removeAllListeners('error');
    } else {
      reuse?.cancel();
      try {
        tts = new GradiumTtsStream(npcId);
      } catch {
        return Promise.resolve(false);
      }
    }
    return new Promise((resolve) => {
      let done = false;
      let gotAudio = false;
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        clearInterval(watch);
        resolve(ok);
      };
      // the turn was cancelled (player interrupted, beat changed): stop speaking
      const watch = setInterval(() => {
        if (turn.closed) {
          tts.cancel();
          finish(false);
        }
      }, 100);
      tts.on('audio', (chunk: Buffer) => {
        if (turn.closed) return;
        gotAudio = true;
        onAudio();
        this.sendAudio(turn.id, chunk);
      });
      tts.on('end', () => finish(gotAudio));
      tts.on('error', (err: Error) => {
        console.warn(`[voice] Gradium could not voice mission line for ${npcId}: ${err.message}`);
        finish(false);
      });
      tts.speak(text.trim().slice(0, 600));
    });
  }

  private endTurn() {
    const turn = this.turn;
    if (!turn) return;
    turn.closed = true;
    activeTurns = Math.max(0, activeTurns - 1);
    turn.mission?.abort.abort();
    turn.overseerAbort?.abort();
    turn.asr?.close();
    turn.preTts?.cancel();
    const spec = turn.speculation;
    if (spec) {
      spec.abort.abort();
      spec.tts?.cancel();
    }
    turn.pendingFlush?.resolve();
    this.turn = null;
  }

  // ------------------------------------------------------- one-off speech
  private speakLine(id: number, npcId: NpcId, text: string) {
    if (!isNpcId(npcId) || !text.trim()) return;
    this.speakJob?.tts.cancel();
    this.speakJob = null;
    const clean = text.trim().slice(0, 600);
    const failed = (reason: string) => {
      console.warn(`[voice] Gradium could not speak ${npcId}'s line, falling back to text: ${reason}`);
      this.send({ type: 'tts_failed', turnId: id, npcId, text: clean });
    };
    if (!process.env.GRADIUM_API_KEY) {
      failed('GRADIUM_API_KEY is not configured');
      return;
    }
    let tts: GradiumTtsStream;
    try {
      tts = new GradiumTtsStream(npcId);
    } catch (err) {
      failed(err instanceof Error ? err.message : 'connect failed');
      return;
    }
    this.speakJob = { id, tts };
    this.send({ type: 'tts_start', turnId: id, sampleRate: TTS_SAMPLE_RATE });
    tts.on('audio', (chunk: Buffer) => this.sendAudio(id, chunk));
    tts.on('end', () => {
      this.send({ type: 'tts_end', turnId: id });
      if (this.speakJob?.tts === tts) this.speakJob = null;
    });
    tts.on('error', (err: Error) => {
      if (this.speakJob?.tts === tts) this.speakJob = null;
      failed(err.message);
    });
    tts.speak(clean);
  }
}

const MISSION_BEAT_BY_ID = new Map(MISSION_BEATS.map((b) => [b.id, b]));

/** The cast voice a mission target speaks with (Aura borrows a real voice). */
function missionVoice(beatId: VectorId): NpcId {
  const target = MISSION_BEAT_BY_ID.get(beatId)!.targetNpcId as MissionTargetId;
  return (MISSION_TTS_VOICE[target] ?? target) as NpcId;
}

function parseMission(raw: unknown): MissionTurnCtx | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const beat = MISSION_BEAT_BY_ID.get(m.beatId as VectorId);
  if (!beat || (beat.kind !== 'conversation' && beat.kind !== 'ai_chat')) return null;
  const history = Array.isArray(m.history)
    ? m.history
        .filter(
          (h): h is { role: 'player' | 'target'; text: string } =>
            !!h && (h.role === 'player' || h.role === 'target') && typeof h.text === 'string'
        )
        .slice(-8)
        .map((h) => ({ role: h.role, text: h.text.slice(0, 600) }))
    : [];
  const scripted = typeof m.text === 'string' && m.text.trim() ? m.text.trim().slice(0, 600) : null;
  return {
    beatId: beat.id,
    history,
    echoVoice: isNpcId(m.echoVoice) ? m.echoVoice : null,
    scripted,
    abort: new AbortController(),
  };
}

export const LIVE_VOICE_PATH = '/api/voice/live';

/** Attach the live voice WebSocket to the HTTP server (only our path is upgraded). */
export function attachLiveVoice(server: Server): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  setTimeout(() => void warmFillers(), 1500).unref();
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== LIVE_VOICE_PATH) return; // leave other upgrades (e.g. Vite HMR) alone
    wss.handleUpgrade(req, socket, head, (ws) => {
      new LiveVoiceConnection(ws, req);
    });
  });
}
