/**
 * Breach / recovery sound effects for the Operation Kill Chain finale.
 *
 * Pure Web Audio synthesis (no audio files):
 *  - primeBreachAudio(): create/resume the shared AudioContext from a user gesture
 *    so later playback (e.g. from a setTimeout) is not blocked by autoplay policy.
 *  - playBreachSiren(ms): loud wailing emergency siren + pulsing klaxon + low rumble.
 *  - playCalmResolve(): soft "all clear" pad chord with chimes and a light echo.
 *
 * Every play function returns an idempotent stop() and degrades to a no-op when
 * Web Audio is unavailable. All nodes are stopped and disconnected on stop/finish.
 */

type Stop = () => void;

const NOOP: Stop = () => {};

let sharedCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!sharedCtx || sharedCtx.state === 'closed') {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctor) return null;
      sharedCtx = new Ctor();
    }
    if (sharedCtx.state === 'suspended') {
      void sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

/** Create/resume the shared AudioContext. Call inside a user-gesture handler. */
export function primeBreachAudio(): void {
  getCtx();
}

/** Tracks the nodes of one sound so they can all be torn down together. */
class Voice {
  private sources: AudioScheduledSourceNode[] = [];
  private nodes: AudioNode[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private done = false;

  constructor(
    private ctx: AudioContext,
    private master: GainNode,
  ) {
    this.nodes.push(master);
  }

  add<T extends AudioNode>(node: T): T {
    this.nodes.push(node);
    return node;
  }

  osc(type: OscillatorType, freq: number): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    this.sources.push(o);
    this.nodes.push(o);
    return o;
  }

  gain(value: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = value;
    return this.add(g);
  }

  startAll(at: number): void {
    for (const s of this.sources) {
      try {
        s.start(at);
      } catch {
        /* already started */
      }
    }
  }

  /** Schedule natural cleanup after `ms`. */
  finishAfter(ms: number): void {
    this.timer = setTimeout(() => this.teardown(), ms);
  }

  /** Quick fade then teardown. Idempotent. */
  stop(fadeSec: number): void {
    if (this.done) return;
    try {
      const now = this.ctx.currentTime;
      const g = this.master.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0, now + fadeSec);
    } catch {
      /* ignore */
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.teardown(), fadeSec * 1000 + 40);
  }

  private teardown(): void {
    if (this.done) return;
    this.done = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* not started / already stopped */
      }
    }
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.sources = [];
    this.nodes = [];
  }
}

/**
 * Loud emergency alarm: two detuned sawtooth/square oscillators wailing
 * ~600↔1400 Hz, a pulsing square-wave klaxon beep, and a low filtered rumble,
 * all through a compressor. Fades out over the last ~200 ms of `durationMs`.
 */
export function playBreachSiren(durationMs = 2800): Stop {
  const ctx = getCtx();
  if (!ctx) return NOOP;
  try {
    const t0 = ctx.currentTime + 0.01;
    const dur = Math.max(0.3, durationMs / 1000);
    const end = t0 + dur;
    const fade = Math.min(0.2, dur / 3);

    const master = ctx.createGain();
    const v = new Voice(ctx, master);

    const comp = v.add(ctx.createDynamicsCompressor());
    comp.threshold.value = -18;
    comp.knee.value = 6;
    comp.ratio.value = 8;
    comp.attack.value = 0.003;
    comp.release.value = 0.15;
    comp.connect(master);
    master.connect(ctx.destination);

    // Master envelope: fast attack, hold, fade at the end.
    master.gain.setValueAtTime(0, t0);
    master.gain.linearRampToValueAtTime(0.5, t0 + 0.04);
    master.gain.setValueAtTime(0.5, end - fade);
    master.gain.linearRampToValueAtTime(0, end);

    // --- Wailing siren (center 1000 Hz ± 400 Hz) ---
    const wailLfo = v.osc('sine', 0.9);
    const wailDepth = v.gain(400);
    wailLfo.connect(wailDepth);

    const sirenA = v.osc('sawtooth', 1000);
    const sirenB = v.osc('square', 1000);
    sirenB.detune.value = 14;
    wailDepth.connect(sirenA.frequency);
    wailDepth.connect(sirenB.frequency);

    const sirenTone = v.add(ctx.createBiquadFilter());
    sirenTone.type = 'lowpass';
    sirenTone.frequency.value = 4200;
    sirenTone.Q.value = 0.7;
    const sirenGain = v.gain(0.32);
    sirenA.connect(sirenTone);
    sirenB.connect(sirenTone);
    sirenTone.connect(sirenGain);
    sirenGain.connect(comp);

    // --- Pulsing klaxon beep (square 740 Hz gated at ~4 Hz) ---
    const klax = v.osc('square', 740);
    const klaxBand = v.add(ctx.createBiquadFilter());
    klaxBand.type = 'bandpass';
    klaxBand.frequency.value = 1500;
    klaxBand.Q.value = 0.8;
    const klaxGate = v.gain(0.14); // offset; LFO swings it 0..0.28
    const gateLfo = v.osc('square', 4);
    const gateDepth = v.gain(0.14);
    gateLfo.connect(gateDepth);
    gateDepth.connect(klaxGate.gain);
    klax.connect(klaxBand);
    klaxBand.connect(klaxGate);
    klaxGate.connect(comp);

    // --- Low rumble for weight ---
    const rumbleA = v.osc('sawtooth', 48);
    const rumbleB = v.osc('sawtooth', 48);
    rumbleB.detune.value = -22;
    const rumbleLp = v.add(ctx.createBiquadFilter());
    rumbleLp.type = 'lowpass';
    rumbleLp.frequency.value = 180;
    const rumbleGain = v.gain(0.35);
    rumbleA.connect(rumbleLp);
    rumbleB.connect(rumbleLp);
    rumbleLp.connect(rumbleGain);
    rumbleGain.connect(comp);

    v.startAll(t0);
    v.finishAfter(dur * 1000 + 120);

    return () => v.stop(0.12);
  } catch {
    return NOOP;
  }
}

/**
 * Calm "all clear / recovered" sound: a soft Cmaj9 pad (sine + triangle,
 * ~1.2 s attack) under a gentle low-pass, two soft bell chimes, and a light
 * feedback-delay echo. ~7.5 s total with a natural decay.
 */
export function playCalmResolve(): Stop {
  const ctx = getCtx();
  if (!ctx) return NOOP;
  try {
    const t0 = ctx.currentTime + 0.02;
    const total = 7.5;

    const master = ctx.createGain();
    const v = new Voice(ctx, master);
    master.gain.value = 0.25;
    master.connect(ctx.destination);

    // Dry bus + simple echo send.
    const bus = v.gain(1);
    bus.connect(master);

    const delay = v.add(ctx.createDelay(1.5));
    delay.delayTime.value = 0.34;
    const feedback = v.gain(0.38);
    const wetLp = v.add(ctx.createBiquadFilter());
    wetLp.type = 'lowpass';
    wetLp.frequency.value = 2200;
    const wet = v.gain(0.3);
    delay.connect(wetLp);
    wetLp.connect(feedback);
    feedback.connect(delay);
    wetLp.connect(wet);
    wet.connect(master);
    bus.connect(delay);

    // --- Pad: Cmaj9 voicing ---
    const padLp = v.add(ctx.createBiquadFilter());
    padLp.type = 'lowpass';
    padLp.frequency.setValueAtTime(700, t0);
    padLp.frequency.linearRampToValueAtTime(1800, t0 + 2.5);
    padLp.Q.value = 0.5;
    const padEnv = v.gain(0);
    padEnv.gain.setValueAtTime(0, t0);
    padEnv.gain.linearRampToValueAtTime(0.5, t0 + 1.2);
    padEnv.gain.setValueAtTime(0.5, t0 + 3.4);
    padEnv.gain.exponentialRampToValueAtTime(0.0008, t0 + total - 0.2);
    padEnv.gain.linearRampToValueAtTime(0, t0 + total);
    padLp.connect(padEnv);
    padEnv.connect(bus);

    const chord = [130.81, 196.0, 329.63, 493.88, 587.33]; // C3 G3 E4 B4 D5
    chord.forEach((f, i) => {
      const level = 0.16 / (1 + i * 0.25);
      const s = v.osc('sine', f);
      s.detune.value = (i % 2 ? 1 : -1) * 4;
      const tri = v.osc('triangle', f);
      tri.detune.value = (i % 2 ? -1 : 1) * 6;
      const g = v.gain(level);
      const gt = v.gain(level * 0.45);
      s.connect(g);
      tri.connect(gt);
      g.connect(padLp);
      gt.connect(padLp);
    });

    // --- Soft bell chimes (fundamental + inharmonic partial) ---
    const bell = (freq: number, at: number, peak: number): void => {
      const env = v.gain(0);
      env.gain.setValueAtTime(0, at);
      env.gain.linearRampToValueAtTime(peak, at + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0005, at + 2.6);
      env.connect(bus);
      const fund = v.osc('sine', freq);
      const part = v.osc('sine', freq * 2.76);
      const partGain = v.gain(0.25);
      fund.connect(env);
      part.connect(partGain);
      partGain.connect(env);
    };
    bell(783.99, t0 + 1.1, 0.12); // G5
    bell(1174.66, t0 + 2.0, 0.09); // D6
    bell(987.77, t0 + 3.1, 0.07); // B5

    v.startAll(t0);
    v.finishAfter(total * 1000 + 1500); // let the echo tail ring out

    return () => v.stop(0.12);
  } catch {
    return NOOP;
  }
}
