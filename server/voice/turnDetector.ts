/**
 * Deterministic end-of-turn detector.
 *
 * Every timer here runs on the AUDIO clock (number of 80 ms frames received),
 * never on wall-clock time, so the same audio always produces the same
 * decisions. Inputs:
 *   - pushFrame(rms)   one call per 80 ms PCM frame (energy of that frame)
 *   - pushVad(probs)   Gradium `step` inactivity probabilities (0.5/1/2/3 s horizons)
 *   - pushText(text)   Gradium transcript words
 *   - markStable()     Gradium answered our flush, transcript is final for now
 *   - overseerVerdict  Hydrogen overseer's opinion on an ambiguous pause
 *   - forceCommit()    the player clicked the cube again
 *
 * The detector never waits on the overseer: the hard silence cap always wins.
 * The overseer can only commit early (complete) or extend the cap (incomplete),
 * within fixed bounds.
 */

export const TURN_TIMING = {
  FRAME_MS: 80,
  /** voiced frames in a row before we accept that the player started talking */
  SPEECH_START_FRAMES: 3,
  /** voiced frames in a row that cancel a pause (player kept talking) */
  RESUME_FRAMES: 3,
  /** silence before a pause becomes a soft endpoint candidate (with VAD agreement) */
  SOFT_SILENCE_MS: 400,
  /** consecutive Gradium VAD steps that must agree the speaker went quiet */
  VAD_SOFT_STREAK: 3,
  VAD_SOFT_P1: 0.7, // inactivity prob, 1 s horizon
  VAD_SOFT_P2: 0.5, // inactivity prob, 2 s horizon
  /** VAD says "definitely not speech" (0.5 s and 1 s horizons) — energy is treated as noise */
  VAD_NOISE_P0: 0.85,
  VAD_NOISE_P1: 0.8,
  /** speech must be at least this fraction of the speaker's running level to count as voiced */
  SPEECH_LEVEL_RATIO: 0.3,
  /** silence that triggers a soft endpoint (flush + overseer) even if VAD disagrees */
  SOFT_FALLBACK_SILENCE_MS: 700,
  /** Gradium VAD 2 s-horizon inactivity below this = it expects more speech → extended cap */
  VAD_CONTINUE_P2: 0.35,
  /** soft endpoint threshold when Gradium VAD is unavailable (energy only) */
  ENERGY_ONLY_SOFT_SILENCE_MS: 700,
  /** silence after which the turn ends no matter what (transcript shape unknown) */
  HARD_SILENCE_MS: 1500,
  /**
   * Unpunctuated transcript that does not dangle ("hey barney nice bread"): the
   * Hydrogen overseer decides, with this as the deterministic deadline. Waiting
   * is nearly free: the character's reply is already being generated
   * speculatively (~2–3 s), which is longer than the overseer takes (~1–1.7 s).
   */
  OVERSEER_DEADLINE_MS: 1800,
  /** extended cap when the overseer believes the sentence is unfinished */
  EXTENDED_HARD_SILENCE_MS: 2400,
  /** if the ASR flush has not answered after this much audio, proceed anyway */
  STABLE_TIMEOUT_MS: 480,
  /** nobody spoke at all */
  NO_SPEECH_TIMEOUT_MS: 7000,
  /** hard cap on a single utterance */
  MAX_TURN_MS: 25000,
  /** energy gate */
  MIN_RMS_THRESHOLD: 0.012,
  MAX_RMS_THRESHOLD: 0.08,
  NOISE_FLOOR_MULTIPLIER: 3.5,
} as const;

/** Words that strongly suggest the player is mid-sentence. */
const TRAILING_CONTINUATION = new Set([
  'and', 'so', 'but', 'or', 'because', 'cause', 'the', 'a', 'an', 'to', 'if', 'could', 'would',
  'should', 'can', 'um', 'uh', 'erm', 'like', 'with', 'of', 'for', 'my', 'your', 'our', 'their',
  'his', 'her', 'is', 'are', 'was', 'that', 'then', 'when', 'what', 'where', 'which', 'who',
  'about', 'into', 'from', 'at', 'in', 'on', 'just', 'also', 'maybe', 'i', "i'm", 'we', 'you',
]);

export type CommitReason =
  | 'punctuation'
  | 'overseer'
  | 'silence'
  | 'extended_silence'
  | 'energy_silence'
  | 'max_length'
  | 'forced';

export type TurnEvent =
  | { type: 'speech_start'; atMs: number }
  | { type: 'soft_endpoint'; atMs: number; version: number }
  | { type: 'resumed'; atMs: number }
  | { type: 'judge'; atMs: number; version: number; transcript: string }
  | { type: 'commit'; atMs: number; reason: CommitReason; transcript: string; version: number }
  | { type: 'no_speech'; atMs: number };

export type TranscriptShape = 'complete' | 'continuing' | 'ambiguous';

/** Deterministic text heuristic used before asking the overseer. */
export function classifyTranscript(transcript: string): TranscriptShape {
  const text = transcript.trim();
  if (!text) return 'ambiguous';
  const words = text.toLowerCase().split(/\s+/);
  const last = words[words.length - 1].replace(/[^a-z']+$/g, '');
  const endsWithTerminal = /[.!?]["')\]]*$/.test(text);
  const endsWithComma = /[,;:\-–—]$/.test(text) || /\.\.\.$/.test(text);
  if (endsWithComma) return 'continuing';
  // ASR punctuation on a dangling word is unreliable ("if you could?") — let the overseer decide
  if (TRAILING_CONTINUATION.has(last)) return /[!?]$/.test(text) ? 'ambiguous' : 'continuing';
  if (endsWithTerminal) return 'complete';
  return 'ambiguous';
}

export interface TurnDetectorOptions {
  /** false when Gradium ASR could not be reached; energy + Gemini fallback only */
  asrAvailable: boolean;
}

export class TurnDetector {
  readonly timing = TURN_TIMING;

  private frames = 0;
  private asrAvailable: boolean;

  private noiseFloor = 0.004;
  private speechLevel = 0;
  private voicedRun = 0;
  private lastVoiceFrame = -1;
  private speechStarted = false;

  private vad: number[] | null = null;
  private vadQuietStreak = 0;

  private words: string[] = [];
  private version = 0;

  private inSoftPause = false;
  private softStartedAtFrame = -1;
  private softLastVoiceFrame = -1;
  private stableVersion = -1;
  private judgedVersion = -1;
  private overseerSaysIncomplete = false;
  /** shape of the stable transcript for the current pause (null = unknown/stale) */
  private pauseShape: TranscriptShape | null = null;
  private done = false;

  constructor(opts: TurnDetectorOptions) {
    this.asrAvailable = opts.asrAvailable;
  }

  get elapsedMs(): number {
    return this.frames * TURN_TIMING.FRAME_MS;
  }

  get transcript(): string {
    return this.words.join(' ').replace(/\s+/g, ' ').trim();
  }

  get transcriptVersion(): number {
    return this.version;
  }

  get isDone(): boolean {
    return this.done;
  }

  get hasSpeech(): boolean {
    return this.speechStarted;
  }

  setAsrAvailable(available: boolean): void {
    this.asrAvailable = available;
    if (!available) this.vad = null;
  }

  private silenceMs(): number {
    if (this.lastVoiceFrame < 0) return this.elapsedMs;
    return (this.frames - 1 - this.lastVoiceFrame) * TURN_TIMING.FRAME_MS;
  }

  private rmsThreshold(): number {
    let threshold = Math.max(
      TURN_TIMING.MIN_RMS_THRESHOLD,
      this.noiseFloor * TURN_TIMING.NOISE_FLOOR_MULTIPLIER
    );
    // never demand more than a fraction of how loud this speaker actually is
    if (this.speechLevel > 0) {
      threshold = Math.min(threshold, Math.max(TURN_TIMING.MIN_RMS_THRESHOLD, this.speechLevel * TURN_TIMING.SPEECH_LEVEL_RATIO));
    }
    return Math.min(TURN_TIMING.MAX_RMS_THRESHOLD, threshold);
  }

  private commit(reason: CommitReason): TurnEvent[] {
    this.done = true;
    return [
      {
        type: 'commit',
        atMs: this.elapsedMs,
        reason,
        transcript: this.transcript,
        version: this.version,
      },
    ];
  }

  private enterResumed(): TurnEvent[] {
    if (!this.inSoftPause) return [];
    this.inSoftPause = false;
    this.softStartedAtFrame = -1;
    this.overseerSaysIncomplete = false;
    this.pauseShape = null;
    this.vadQuietStreak = 0;
    return [{ type: 'resumed', atMs: this.elapsedMs }];
  }

  /** One 80 ms frame of microphone audio. */
  pushFrame(rms: number): TurnEvent[] {
    if (this.done) return [];
    this.frames += 1;
    const out: TurnEvent[] = [];
    const frameIdx = this.frames - 1;

    const energetic = rms > this.rmsThreshold();
    const vadSaysNoise =
      this.vad !== null &&
      this.vad[0] >= TURN_TIMING.VAD_NOISE_P0 &&
      this.vad[1] >= TURN_TIMING.VAD_NOISE_P1;
    const voiced = energetic && !vadSaysNoise;

    if (voiced) {
      this.voicedRun += 1;
      this.lastVoiceFrame = frameIdx;
      this.speechLevel = this.speechLevel === 0 ? rms : this.speechLevel * 0.9 + rms * 0.1;
    } else {
      this.voicedRun = 0;
      // Adapt the noise floor only before speech or inside a real pause — never
      // on quiet syllables mid-sentence, which would ratchet the gate upward.
      const inRealPause = !this.speechStarted || this.silenceMs() >= TURN_TIMING.SOFT_SILENCE_MS;
      if (inRealPause) {
        this.noiseFloor = rms < this.noiseFloor
          ? this.noiseFloor * 0.8 + rms * 0.2 // fall fast
          : this.noiseFloor * 0.98 + rms * 0.02; // rise slowly
      }
    }

    if (!this.speechStarted && this.voicedRun >= TURN_TIMING.SPEECH_START_FRAMES) {
      this.speechStarted = true;
      out.push({ type: 'speech_start', atMs: this.elapsedMs });
    }

    if (this.inSoftPause && this.voicedRun >= TURN_TIMING.RESUME_FRAMES) {
      out.push(...this.enterResumed());
    }

    if (this.elapsedMs >= TURN_TIMING.MAX_TURN_MS) {
      if (this.speechStarted || this.words.length > 0) return [...out, ...this.commit('max_length')];
      this.done = true;
      return [...out, { type: 'no_speech', atMs: this.elapsedMs }];
    }

    if (!this.speechStarted && this.words.length === 0) {
      if (this.elapsedMs >= TURN_TIMING.NO_SPEECH_TIMEOUT_MS) {
        this.done = true;
        out.push({ type: 'no_speech', atMs: this.elapsedMs });
      }
      return out;
    }

    const silence = this.silenceMs();

    // Soft endpoint: enough silence and (if available) Gradium VAD agrees.
    if (!this.inSoftPause && !voiced) {
      const vadAgrees = this.asrAvailable
        ? (this.vadQuietStreak >= TURN_TIMING.VAD_SOFT_STREAK && silence >= TURN_TIMING.SOFT_SILENCE_MS) ||
          silence >= TURN_TIMING.SOFT_FALLBACK_SILENCE_MS
        : silence >= TURN_TIMING.ENERGY_ONLY_SOFT_SILENCE_MS;
      const hasContent = !this.asrAvailable || this.words.length > 0;
      if (vadAgrees && hasContent) {
        this.inSoftPause = true;
        this.softStartedAtFrame = frameIdx;
        this.softLastVoiceFrame = this.lastVoiceFrame;
        out.push({ type: 'soft_endpoint', atMs: this.elapsedMs, version: this.version });
        if (!this.asrAvailable) {
          // nothing to flush/judge without ASR: the energy pause is the endpoint
          return [...out, ...this.commit('energy_silence')];
        }
      }
    }

    // Flush never came back: treat the transcript as stable after a bounded wait.
    if (
      this.inSoftPause &&
      this.stableVersion !== this.version &&
      (frameIdx - this.softStartedAtFrame) * TURN_TIMING.FRAME_MS >= TURN_TIMING.STABLE_TIMEOUT_MS
    ) {
      out.push(...this.markStable());
      if (this.done) return out;
    }

    // Hard caps (deterministic, always win).
    // Gradium's VAD is semantic: after "if you could" it predicts more speech.
    const vadExpectsMore =
      this.asrAvailable && this.vad !== null && this.vad[2] < TURN_TIMING.VAD_CONTINUE_P2;
    const extended =
      this.overseerSaysIncomplete || vadExpectsMore || this.pauseShape === 'continuing';
    const hardCap = extended
      ? TURN_TIMING.EXTENDED_HARD_SILENCE_MS
      : this.pauseShape === 'ambiguous'
        ? TURN_TIMING.OVERSEER_DEADLINE_MS
        : TURN_TIMING.HARD_SILENCE_MS;
    if (silence >= hardCap) {
      if (this.words.length === 0 && this.asrAvailable) {
        this.done = true;
        return [...out, { type: 'no_speech', atMs: this.elapsedMs }];
      }
      return [
        ...out,
        ...this.commit(extended ? 'extended_silence' : 'silence'),
      ];
    }

    return out;
  }

  /** Gradium `step` message: inactivity probabilities for each horizon. */
  pushVad(probs: number[]): TurnEvent[] {
    if (this.done || probs.length < 3) return [];
    this.vad = probs;
    const quiet = probs[1] >= TURN_TIMING.VAD_SOFT_P1 && probs[2] >= TURN_TIMING.VAD_SOFT_P2;
    this.vadQuietStreak = quiet ? this.vadQuietStreak + 1 : 0;
    return [];
  }

  /**
   * Gradium transcript text. `startS` is the word's start on the ASR audio clock,
   * which is the same clock as our frames because every frame is forwarded.
   * Words arrive ~0.3–0.7 s late, so a word only counts as the player resuming
   * when it STARTED after the pause began; otherwise it is a late word that
   * belongs to the utterance we are already ending.
   */
  pushText(text: string, startS?: number): TurnEvent[] {
    if (this.done) return [];
    const clean = text.trim();
    if (!clean) return [];
    this.words.push(clean);
    this.version += 1;
    this.pauseShape = null; // transcript changed; re-evaluated on the next flush

    const startFrame =
      typeof startS === 'number' && Number.isFinite(startS)
        ? Math.floor((startS * 1000) / TURN_TIMING.FRAME_MS)
        : this.frames - 1;
    const out: TurnEvent[] = [];
    if (!this.speechStarted) {
      this.speechStarted = true;
      out.push({ type: 'speech_start', atMs: this.elapsedMs });
    }
    // new speech = a word that began clearly after the last voiced frame before the pause
    const resumesPause = this.inSoftPause && startFrame > this.softLastVoiceFrame + 1;
    this.lastVoiceFrame = Math.max(this.lastVoiceFrame, Math.min(startFrame, this.frames - 1));
    if (resumesPause) out.push(...this.enterResumed());
    return out;
  }

  /** The ASR flush completed: the transcript is as final as it gets for this pause. */
  markStable(): TurnEvent[] {
    if (this.done) return [];
    this.stableVersion = this.version;
    if (!this.inSoftPause || this.words.length === 0) return [];

    const shape = classifyTranscript(this.transcript);
    this.pauseShape = shape;
    if (shape === 'complete') return this.commit('punctuation');
    if (this.judgedVersion !== this.version) {
      this.judgedVersion = this.version;
      if (shape === 'continuing') this.overseerSaysIncomplete = true;
      return [
        { type: 'judge', atMs: this.elapsedMs, version: this.version, transcript: this.transcript },
      ];
    }
    return [];
  }

  /** Overseer's answer for a given transcript version. Stale verdicts are ignored. */
  overseerVerdict(version: number, complete: boolean): TurnEvent[] {
    if (this.done || version !== this.version || !this.inSoftPause) return [];
    if (complete) return this.commit('overseer');
    this.overseerSaysIncomplete = true;
    return [];
  }

  /** Player clicked to send now. */
  forceCommit(): TurnEvent[] {
    if (this.done) return [];
    if (this.words.length === 0 && this.asrAvailable && !this.speechStarted) {
      this.done = true;
      return [{ type: 'no_speech', atMs: this.elapsedMs }];
    }
    return this.commit('forced');
  }
}

/** RMS of a PCM16 little-endian mono buffer, normalised to 0..1. */
export function pcm16Rms(buf: Buffer): number {
  const samples = Math.floor(buf.length / 2);
  if (samples === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const s = buf.readInt16LE(i * 2) / 32768;
    sum += s * s;
  }
  return Math.sqrt(sum / samples);
}
