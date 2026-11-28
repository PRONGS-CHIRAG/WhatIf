class SoundEffects {
  private ctx: AudioContext | null = null;
  public muted = false;

  private getContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(freq: number, duration: number, type: OscillatorType = 'sine', gainVal = 0.04) {
    const ctx = this.getContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(gainVal, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  }

  playStep() {
    this.playTone(340, 0.08, 'triangle', 0.03);
  }

  playSuccess() {
    this.playTone(523.25, 0.12, 'sine', 0.04);
    setTimeout(() => this.playTone(659.25, 0.16, 'sine', 0.04), 70);
  }

  playAlert() {
    this.playTone(220, 0.16, 'sawtooth', 0.03);
    setTimeout(() => this.playTone(185, 0.2, 'sawtooth', 0.03), 110);
  }

  playTerminal() {
    this.playTone(720, 0.05, 'square', 0.015);
  }

  playVaultOpen() {
    [440, 554.37, 659.25, 880].forEach((freq, i) => {
      setTimeout(() => this.playTone(freq, 0.25, 'triangle', 0.045), i * 80);
    });
  }
}

export const soundFx = new SoundEffects();
