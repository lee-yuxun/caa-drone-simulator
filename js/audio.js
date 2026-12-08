/**
 * 輕量級航太音效合成器（Web Audio API）
 * 提供螺旋槳轉速混音、5 秒停懸讀秒提示音、航點通過音效與違規警示音
 */
class SimAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.rotorOsc1 = null;
    this.rotorOsc2 = null;
    this.rotorGain = null;
    this.initialized = false;
    this.lastWarnTime = 0;
  }

  ensureContext() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 340;

      this.rotorGain = this.ctx.createGain();
      this.rotorGain.gain.value = 0.0;

      this.rotorOsc1 = this.ctx.createOscillator();
      this.rotorOsc1.type = 'sawtooth';
      this.rotorOsc1.frequency.value = 92;

      this.rotorOsc2 = this.ctx.createOscillator();
      this.rotorOsc2.type = 'triangle';
      this.rotorOsc2.frequency.value = 185;

      this.rotorOsc1.connect(filter);
      this.rotorOsc2.connect(filter);
      filter.connect(this.rotorGain);
      this.rotorGain.connect(this.ctx.destination);

      this.rotorOsc1.start();
      this.rotorOsc2.start();
      this.initialized = true;
    } catch (e) {
      // Ignore autoplay or audio device restrictions
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.rotorGain && this.ctx) {
      this.rotorGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  updateRotor(armed, motorPower) {
    if (!this.initialized || !this.ctx || !this.rotorGain) return;
    const now = this.ctx.currentTime;
    if (this.muted || !armed) {
      this.rotorGain.gain.setTargetAtTime(0.0, now, 0.08);
      return;
    }
    const clamped = Math.max(0, Math.min(1, motorPower));
    const targetGain = 0.018 + clamped * 0.038;
    const baseFreq = 82 + clamped * 115;
    this.rotorGain.gain.setTargetAtTime(targetGain, now, 0.06);
    this.rotorOsc1.frequency.setTargetAtTime(baseFreq, now, 0.06);
    this.rotorOsc2.frequency.setTargetAtTime(baseFreq * 2.01, now, 0.06);
  }

  playTone(freq, duration = 0.1, type = 'sine', volume = 0.08, delay = 0) {
    if (this.muted) return;
    this.ensureContext();
    if (!this.ctx) return;

    const start = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  playTick() {
    this.playTone(880, 0.055, 'sine', 0.05);
  }

  playStepPass() {
    this.playTone(660, 0.1, 'sine', 0.08, 0);
    this.playTone(880, 0.16, 'sine', 0.09, 0.09);
  }

  playCourseComplete() {
    this.playTone(523.25, 0.11, 'triangle', 0.09, 0);
    this.playTone(659.25, 0.11, 'triangle', 0.09, 0.1);
    this.playTone(783.99, 0.11, 'triangle', 0.09, 0.2);
    this.playTone(1046.5, 0.28, 'triangle', 0.11, 0.3);
  }

  playWarning() {
    const now = performance.now();
    if (now - this.lastWarnTime < 1400) return;
    this.lastWarnTime = now;
    this.playTone(310, 0.14, 'sawtooth', 0.055, 0);
    this.playTone(260, 0.16, 'sawtooth', 0.055, 0.16);
  }
}

window.SimAudio = SimAudio;
