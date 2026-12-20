/**
 * Procedural Web Audio Engine with synthetic stadium hall reverb impulse
 * Zero external audio assets required.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.03);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;
      this.masterGain.connect(this.ctx.destination);

      // Build stereo synthetic stadium reverb impulse (1.4s lush decay)
      const sr = this.ctx.sampleRate;
      const len = Math.floor(sr * 1.4);
      const ir = this.ctx.createBuffer(2, len, sr);
      for (let ch = 0; ch < 2; ch++) {
        const data = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const env = Math.pow(1 - i / len, 2.6);
          data[i] = (Math.random() * 2 - 1) * env * 0.45;
        }
      }
      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = ir;

      this.reverbSend = this.ctx.createGain();
      this.reverbSend.gain.value = 0.24;
      this.reverbNode.connect(this.reverbSend);
      this.reverbSend.connect(this.masterGain);

      // Shared white noise buffer for swishes, chalk, shatter & crowd
      const nLen = sr * 2;
      this.noiseBuffer = this.ctx.createBuffer(1, nLen, sr);
      const nd = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < nLen; i++) {
        nd[i] = Math.random() * 2 - 1;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private ready(): boolean {
    return Boolean(this.ctx && this.masterGain && !this.muted && this.ctx.state === 'running');
  }

  playRelease(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(650, now + 0.12);
    filter.Q.value = 1.6;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.14);
  }

  playBounce(speed: number): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const amp = Math.min(0.65, Math.max(0.06, speed * 0.085));

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(132 + Math.min(40, speed * 4), now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.14);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(gain);
    gain.connect(this.masterGain);
    if (this.reverbNode) gain.connect(this.reverbNode);

    osc.start(now);
    osc.stop(now + 0.17);
  }

  playRimHit(intensity: number): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const amp = Math.min(0.5, Math.max(0.08, intensity * 0.08));

    // Metallic inharmonic partial clang
    const freqs = [245, 512, 860, 1420];
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i] * (0.97 + Math.random() * 0.06), now);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.92, now + 0.25);

      const gain = this.ctx.createGain();
      const partialAmp = amp * (i === 0 ? 0.55 : 0.28 / i);
      gain.gain.setValueAtTime(partialAmp, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

      osc.connect(gain);
      gain.connect(this.masterGain);
      if (this.reverbNode) gain.connect(this.reverbNode);
      osc.start(now);
      osc.stop(now + 0.27);
    }
  }

  playBackboardHit(intensity: number): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const amp = Math.min(0.55, Math.max(0.08, intensity * 0.08));

    // Tempered glass resonant thud
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(168, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.16);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    osc.connect(gain);
    gain.connect(this.masterGain);
    if (this.reverbNode) gain.connect(this.reverbNode);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  playSwish(isPerfect: boolean): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // Crisp net whip envelope
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isPerfect ? 3400 : 2800, now);
    bp.frequency.exponentialRampToValueAtTime(1250, now + 0.22);
    bp.Q.value = 1.9;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isPerfect ? 0.55 : 0.42, now + 0.035);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    if (this.reverbNode) gain.connect(this.reverbNode);
    src.start(now);
    src.stop(now + 0.28);

    // Subtle crisp chime confirmation for perfect release swish
    if (isPerfect) {
      const chime = this.ctx.createOscillator();
      chime.type = 'sine';
      chime.frequency.setValueAtTime(880, now + 0.02);
      chime.frequency.exponentialRampToValueAtTime(1320, now + 0.16);
      const cGain = this.ctx.createGain();
      cGain.gain.setValueAtTime(0.08, now + 0.02);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      chime.connect(cGain);
      cGain.connect(this.masterGain);
      chime.start(now + 0.02);
      chime.stop(now + 0.25);
    }
  }

  playGlassShatter(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // Sub-bass explosion punch
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 0.48);
    const subGain = this.ctx.createGain();
    subGain.gain.setValueAtTime(0.85, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    sub.connect(subGain);
    subGain.connect(this.masterGain);
    if (this.reverbNode) subGain.connect(this.reverbNode);
    sub.start(now);
    sub.stop(now + 0.52);

    // High-frequency tempered glass burst
    const burst = this.ctx.createBufferSource();
    burst.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2400, now);
    const bGain = this.ctx.createGain();
    bGain.gain.setValueAtTime(0.7, now);
    bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    burst.connect(hp);
    hp.connect(bGain);
    bGain.connect(this.masterGain);
    if (this.reverbNode) bGain.connect(this.reverbNode);
    burst.start(now);
    burst.stop(now + 0.75);

    // Scattering crystalline shard tinkles
    for (let i = 0; i < 14; i++) {
      const delay = 0.05 + i * 0.065 + Math.random() * 0.06;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(2800 + Math.random() * 3800, now + delay);
      const tGain = this.ctx.createGain();
      tGain.gain.setValueAtTime(0.09, now + delay);
      tGain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.12);
      osc.connect(tGain);
      tGain.connect(this.masterGain);
      if (this.reverbNode) tGain.connect(this.reverbNode);
      osc.start(now + delay);
      osc.stop(now + delay + 0.13);
    }
  }

  playCrowdCheer(tier: 1 | 2 | 3): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const dur = tier === 3 ? 2.1 : tier === 2 ? 1.4 : 0.9;
    const peak = tier === 3 ? 0.36 : tier === 2 ? 0.25 : 0.16;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(750, now);
    bp.frequency.linearRampToValueAtTime(1180, now + dur * 0.35);
    bp.Q.value = 0.85;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.18);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    if (this.reverbNode) gain.connect(this.reverbNode);
    src.start(now);
    src.stop(now + dur + 0.05);
  }

  playCrowdOoh(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(580, now);
    bp.frequency.exponentialRampToValueAtTime(340, now + 0.55);
    bp.Q.value = 2.2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.62);
  }

  playCountdownTick(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(880, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  playBuzzer(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (const freq of [138, 144, 278]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.setValueAtTime(0.16, now + 0.72);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
      osc.connect(gain);
      gain.connect(this.masterGain);
      if (this.reverbNode) gain.connect(this.reverbNode);
      osc.start(now);
      osc.stop(now + 0.98);
    }
  }

  playOverdriveReady(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, idx) => {
      const t = now + idx * 0.065;
      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }

  playDunkSlam(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // Deep hydraulic rim boom
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.34);
    const sGain = this.ctx.createGain();
    sGain.gain.setValueAtTime(0.9, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    sub.connect(sGain);
    sGain.connect(this.masterGain);
    if (this.reverbNode) sGain.connect(this.reverbNode);
    sub.start(now);
    sub.stop(now + 0.38);

    // Metallic rim rattle + loud net whip
    this.playRimHit(8.5);
    this.playSwish(true);
  }

  playPassWhoosh(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1850, now);
    bp.frequency.exponentialRampToValueAtTime(720, now + 0.11);
    bp.Q.value = 2.0;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.13);
  }

  playBlockSwat(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // Sharp leather palm slap
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1100, now);
    bp.Q.value = 1.4;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.55, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    src.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.masterGain);
    if (this.reverbNode) nGain.connect(this.reverbNode);
    src.start(now);
    src.stop(now + 0.10);

    const thud = this.ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(210, now);
    thud.frequency.exponentialRampToValueAtTime(62, now + 0.12);
    const tGain = this.ctx.createGain();
    tGain.gain.setValueAtTime(0.45, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    thud.connect(tGain);
    tGain.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.14);
  }

  playSneakerSqueak(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const baseF = 2350 + Math.random() * 450;
    osc.frequency.setValueAtTime(baseF, now);
    osc.frequency.exponentialRampToValueAtTime(baseF * 1.24, now + 0.055);
    osc.frequency.exponentialRampToValueAtTime(baseF * 0.94, now + 0.09);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    osc.connect(gain);
    gain.connect(this.masterGain);
    if (this.reverbNode) gain.connect(this.reverbNode);
    osc.start(now);
    osc.stop(now + 0.10);
  }

  playWhistle(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const oscA = this.ctx.createOscillator();
    const oscB = this.ctx.createOscillator();
    oscA.type = 'sine';
    oscB.type = 'sine';
    oscA.frequency.setValueAtTime(2860, now);
    oscB.frequency.setValueAtTime(3020, now);

    // Subtle pea-whistle amplitude trill
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 34;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 0.08;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.22, now + 0.025);
    env.gain.setValueAtTime(0.20, now + 0.28);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    lfo.connect(lfoGain);
    lfoGain.connect(env.gain);
    oscA.connect(env);
    oscB.connect(env);
    env.connect(this.masterGain);
    if (this.reverbNode) env.connect(this.reverbNode);

    lfo.start(now);
    oscA.start(now);
    oscB.start(now);
    lfo.stop(now + 0.38);
    oscA.stop(now + 0.38);
    oscB.stop(now + 0.38);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
