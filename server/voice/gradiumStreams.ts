import { EventEmitter } from 'events';
import WebSocket from 'ws';
import { NpcId } from '../../src/types/game.js';

const GRADIUM_WS_BASE = process.env.GRADIUM_WS_BASE || 'wss://api.gradium.ai/api/speech';

/** 80 ms of 24 kHz PCM16 mono — Gradium's native ASR frame. */
export const ASR_FRAME_BYTES = 3840;
export const ASR_SAMPLE_RATE = 24000;
/** TTS output requested as 24 kHz PCM16 (half the bandwidth of the 48 kHz default). */
export const TTS_SAMPLE_RATE = 24000;

/**
 * One Gradium catalog voice per character, matched to the BBH spec's age,
 * gender and communication style (verified against /api/voices/?include_catalog=true).
 * padding_bonus: negative = faster delivery, positive = slower.
 */
export const NPC_VOICES: Record<NpcId, { voiceId: string; label: string; paddingBonus: number }> = {
  richard: { voiceId: 'nlYB3lceu4gwj9Eu', label: 'Graham', paddingBonus: 0 }, // deep, resonant authority
  alex: { voiceId: 'OceLYI_PPbqsdgdV', label: 'David', paddingBonus: -0.3 }, // young British, dry and relaxed
  sarah: { voiceId: 'GJSxJhSTPAGIPDwy', label: 'Rebecca', paddingBonus: 0 }, // warm, professional, patient
  elena: { voiceId: 'nGzMHMPAWGaJFHOo', label: 'Delia', paddingBonus: 0.2 }, // low, grounded, to the point
  jamie: { voiceId: '2j8TWGsIiUl4G3kj', label: 'Brandon', paddingBonus: -0.4 }, // upbeat young colleague
  victoria: { voiceId: 'SG3KnxbSOkkrY097', label: 'Lauren', paddingBonus: 0 }, // assertive, polished entrepreneur
  marcus: { voiceId: '4NU5PqxX2BdMEtWe', label: 'Nathan', paddingBonus: 0 }, // warm, friendly storyteller
  margaret: { voiceId: 'VWkPPMRhZAAj9iKD', label: 'Tabitha', paddingBonus: 0.3 }, // settled, velvety, wry
};

/** No audio this long after speak() (or a stall mid-stream) counts as a Gradium failure. */
const TTS_STALL_MS = 5000;

function requireKey(): string {
  const key = process.env.GRADIUM_API_KEY;
  if (!key) throw new Error('GRADIUM_API_KEY is not configured on the server.');
  return key;
}

/**
 * Live streaming speech-to-text session. Frames can be pushed before the
 * socket is ready; they are queued and sent in order once Gradium is ready,
 * so the first syllable is never clipped.
 *
 * Events: ready, text(text, startS), vad(probs[]), flushed(flushId), error(err), closed
 */
export class GradiumAsrStream extends EventEmitter {
  private ws: WebSocket | null = null;
  private ready = false;
  private closed = false;
  private pending: Buffer[] = [];
  private flushSeq = 0;

  constructor(private readonly delayInFrames = 8) {
    super();
  }

  connect(): void {
    const ws = new WebSocket(`${GRADIUM_WS_BASE}/asr`, { headers: { 'x-api-key': requireKey() } });
    this.ws = ws;
    ws.on('open', () => {
      ws.send(
        JSON.stringify({
          type: 'setup',
          model_name: 'default',
          input_format: 'pcm',
          json_config: { language: 'en', delay_in_frames: this.delayInFrames },
        })
      );
    });
    ws.on('message', (raw) => {
      let msg: {
        type?: string;
        text?: string;
        start_s?: number;
        vad?: Array<{ inactivity_prob: number }>;
        flush_id?: number;
        message?: string;
      };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      switch (msg.type) {
        case 'ready':
          this.ready = true;
          for (const frame of this.pending) this.sendNow(frame);
          this.pending = [];
          this.emit('ready');
          break;
        case 'text':
          if (msg.text) this.emit('text', msg.text, msg.start_s);
          break;
        case 'step':
        case 'vad':
          if (Array.isArray(msg.vad)) this.emit('vad', msg.vad.map((v) => Number(v.inactivity_prob) || 0));
          break;
        case 'flushed':
          this.emit('flushed', msg.flush_id);
          break;
        case 'error':
          this.fail(new Error(msg.message || 'Gradium ASR error'));
          break;
        default:
          break;
      }
    });
    ws.on('unexpected-response', (_req, res) => this.fail(new Error(`Gradium ASR HTTP ${res.statusCode}`)));
    ws.on('error', (err) => this.fail(err instanceof Error ? err : new Error('Gradium ASR socket error')));
    ws.on('close', () => {
      if (!this.closed) {
        this.closed = true;
        this.emit('closed');
      }
    });
  }

  get isReady(): boolean {
    return this.ready && !this.closed;
  }

  private fail(err: Error) {
    if (this.closed) return;
    this.emit('error', err);
    this.close();
  }

  private sendNow(frame: Buffer) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'audio', audio: frame.toString('base64') }));
    }
  }

  /** Push exactly one 80 ms frame (ASR_FRAME_BYTES). */
  pushFrame(frame: Buffer): void {
    if (this.closed) return;
    if (!this.ready) {
      this.pending.push(frame);
      return;
    }
    this.sendNow(frame);
  }

  /** Ask Gradium to emit any pending words now. Resolves with the flush id. */
  flush(): number {
    const id = ++this.flushSeq;
    if (this.ready && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'flush', flush_id: id }));
    }
    return id;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'end_of_stream' }));
      }
      this.ws?.close();
    } catch {
      // ignore
    }
    this.removeAllListeners('text');
    this.removeAllListeners('vad');
    this.emit('closed');
  }

  /** Re-chunk arbitrary-size PCM into 80 ms frames. Returns the complete frames. */
  static rechunk(stream: { carry: Buffer }, data: Buffer): Buffer[] {
    const buf = stream.carry.length ? Buffer.concat([stream.carry, data]) : data;
    const frames: Buffer[] = [];
    let offset = 0;
    while (offset + ASR_FRAME_BYTES <= buf.length) {
      frames.push(buf.subarray(offset, offset + ASR_FRAME_BYTES));
      offset += ASR_FRAME_BYTES;
    }
    stream.carry = Buffer.from(buf.subarray(offset));
    return frames;
  }
}

/**
 * One streaming TTS utterance. Construct it early (pre-open) so the socket and
 * setup handshake (~400 ms) are done before the reply text exists; then call
 * speak(). Audio chunks are emitted as they arrive.
 *
 * Events: audio(Buffer pcm16@24k), end, error(err)
 */
export class GradiumTtsStream extends EventEmitter {
  private ws: WebSocket;
  private ready = false;
  private queuedText: string | null = null;
  private finished = false;
  private stallTimer: NodeJS.Timeout | null = null;
  private gotAudio = false;
  readonly npcId: NpcId;

  constructor(npcId: NpcId) {
    super();
    this.npcId = npcId;
    const voice = NPC_VOICES[npcId];
    this.ws = new WebSocket(`${GRADIUM_WS_BASE}/tts`, { headers: { 'x-api-key': requireKey() } });
    this.ws.on('open', () => {
      this.ws.send(
        JSON.stringify({
          type: 'setup',
          voice_id: voice.voiceId,
          model_name: 'default',
          output_format: `pcm_${TTS_SAMPLE_RATE}`,
          json_config: voice.paddingBonus ? { padding_bonus: voice.paddingBonus } : undefined,
        })
      );
    });
    this.ws.on('message', (raw) => {
      let msg: { type?: string; audio?: string; message?: string };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type === 'ready') {
        this.ready = true;
        if (this.queuedText !== null) this.sendText(this.queuedText);
      } else if (msg.type === 'audio' && msg.audio) {
        this.gotAudio = true;
        this.armStallTimer();
        this.emit('audio', Buffer.from(msg.audio, 'base64'));
      } else if (msg.type === 'end_of_stream') {
        this.finish();
      } else if (msg.type === 'error') {
        this.fail(new Error(msg.message || 'Gradium TTS error'));
      }
    });
    this.ws.on('unexpected-response', (_req, res) => this.fail(new Error(`Gradium TTS HTTP ${res.statusCode}`)));
    this.ws.on('error', (err) => this.fail(err instanceof Error ? err : new Error('Gradium TTS socket error')));
    this.ws.on('close', () => this.finish());
    // an unused pre-opened socket should never linger
    this.ws.on('open', () => setTimeout(() => this.queuedText === null && this.cancel(), 60_000).unref());
  }

  get isFinished(): boolean {
    return this.finished;
  }

  private sendText(text: string) {
    this.ws.send(JSON.stringify({ type: 'text', text }));
    this.ws.send(JSON.stringify({ type: 'end_of_stream' }));
  }

  speak(text: string): void {
    if (this.finished || this.queuedText !== null) return;
    this.queuedText = text;
    this.armStallTimer();
    if (this.ready) this.sendText(text);
  }

  /** A hung socket (no error, no end) must not hang the turn: treat silence as failure. */
  private armStallTimer() {
    if (this.stallTimer) clearTimeout(this.stallTimer);
    this.stallTimer = setTimeout(() => this.fail(new Error('Gradium TTS stalled (no audio).')), TTS_STALL_MS);
    this.stallTimer.unref();
  }

  private clearStallTimer() {
    if (this.stallTimer) clearTimeout(this.stallTimer);
    this.stallTimer = null;
  }

  private finish() {
    if (this.finished) return;
    // asked to speak but the stream ended silently: that is a failure, not a success
    if (this.queuedText !== null && !this.gotAudio) {
      this.fail(new Error('Gradium TTS ended without audio.'));
      return;
    }
    this.clearStallTimer();
    this.finished = true;
    this.emit('end');
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }

  private fail(err: Error) {
    if (this.finished) return;
    this.clearStallTimer();
    this.emit('error', err);
    this.finished = true;
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }

  cancel(): void {
    if (this.finished) return;
    this.clearStallTimer();
    this.finished = true;
    this.removeAllListeners('audio');
    this.removeAllListeners('end');
    this.removeAllListeners('error');
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}
