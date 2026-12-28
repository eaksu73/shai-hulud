import type { GameEvent, GameState } from './types.ts';

/**
 * Procedural Web Audio synthesizer for desert wind, worm rumble, seismic telegraphing,
 * breach eruptions, sub-sand crossing harmonics, and Spice chimes.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private windGain: GainNode | null = null;
  private rumbleOsc: OscillatorNode | null = null;
  private rumbleGain: GainNode | null = null;
  private muted = false;
  private unlocked = false;
  private lastRumble = -1;
  private lastRumbleFreq = -1;
  private lastWind = -1;

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.6, this.ctx.currentTime, 0.06);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.6;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Create reusable 2-second pink-ish desert noise buffer
      const length = ctx.sampleRate * 2;
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
        b6 = white * 0.115926;
      }
      this.noiseBuffer = buffer;

      // Ambient desert wind loop
      const wind = ctx.createBufferSource();
      wind.buffer = buffer;
      wind.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 340;
      windFilter.Q.value = 1.4;
      const windGain = ctx.createGain();
      windGain.gain.value = 0.16;
      wind.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      wind.start();
      this.windGain = windGain;

      // Continuous low sandworm travel rumble
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = 46;
      const rumbleFilter = ctx.createBiquadFilter();
      rumbleFilter.type = 'lowpass';
      rumbleFilter.frequency.value = 105;
      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0.0;
      osc.connect(rumbleFilter);
      rumbleFilter.connect(rumbleGain);
      rumbleGain.connect(master);
      osc.start();
      this.rumbleOsc = osc;
      this.rumbleGain = rumbleGain;

      this.unlocked = true;
    } catch {
      // Gracefully disable audio if Web Audio is blocked
    }
  }

  public updateAmbient(state: GameState): void {
    if (!this.ctx || !this.rumbleGain || !this.rumbleOsc || !this.windGain) return;
    const now = this.ctx.currentTime;
    const active = state.status === 'PLAYING' && state.player.alive;
    const boosting = active && state.player.boosting;

    const targetRumble = active ? (boosting ? 0.24 : 0.09) : 0.0;
    const targetFreq = boosting ? 62 : 44;
    const targetWind = state.status === 'PAUSED' ? 0.06 : boosting ? 0.28 : 0.16;

    // Only schedule automation when a target actually changes (avoids ~180 events/sec)
    if (targetRumble !== this.lastRumble) {
      this.lastRumble = targetRumble;
      this.rumbleGain.gain.setTargetAtTime(targetRumble, now, 0.1);
    }
    if (targetFreq !== this.lastRumbleFreq) {
      this.lastRumbleFreq = targetFreq;
      this.rumbleOsc.frequency.setTargetAtTime(targetFreq, now, 0.12);
    }
    if (targetWind !== this.lastWind) {
      this.lastWind = targetWind;
      this.windGain.gain.setTargetAtTime(targetWind, now, 0.2);
    }
  }

  public handleEvents(events: GameEvent[], state: GameState): void {
    if (!this.ctx || !this.masterGain || this.muted || this.ctx.state !== 'running') return;
    const player = state.player;

    for (const ev of events) {
      switch (ev.type) {
        case 'SPICE_COLLECT':
          this.playSpiceChime(ev.combo, ev.kind === 'blow' || ev.kind === 'remains');
          break;
        case 'SUB_SAND_CROSSING':
          this.playSubSandWhoosh();
          break;
        case 'WORM_TELEGRAPH': {
          const dist = Math.hypot(ev.x - player.x, ev.z - player.z);
          if (dist < 115) {
            this.playSeismicThrum(Math.max(0.18, 1 - dist / 115));
          }
          break;
        }
        case 'WORM_BREACH': {
          const dist = Math.hypot(ev.x - player.x, ev.z - player.z);
          if (dist < 130) {
            this.playSandBreach(Math.max(0.15, 1 - dist / 130));
          }
          break;
        }
        case 'RIVAL_TAKEDOWN':
          this.playTakedownBoom();
          break;
        case 'PLAYER_DEATH':
          this.playDeath();
          break;
        case 'SPICE_BLOW':
          this.playSpiceBlowHorn();
          break;
      }
    }
  }

  private playSpiceChime(combo: number, rich: boolean): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const baseFreq = (rich ? 587 : 494) * Math.pow(1.06, Math.min(8, combo - 1));

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.35, now + 0.14);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(rich ? 0.16 : 0.09, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  private playSubSandWhoosh(): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(220, now);
      filter.frequency.exponentialRampToValueAtTime(680, now + 0.18);
      filter.Q.value = 3.2;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.32, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain!);
      src.start(now);
      src.stop(now + 0.36);
    }

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(329.6, now);
    osc.frequency.exponentialRampToValueAtTime(493.9, now + 0.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(g);
    g.connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  private playSeismicThrum(intensity: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(58, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.85);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.34 * intensity, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);

    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + 0.92);
  }

  private playSandBreach(intensity: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, now);
      filter.frequency.exponentialRampToValueAtTime(180, now + 0.65);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.62 * intensity, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain!);
      src.start(now);
      src.stop(now + 0.75);
    }

    const sub = ctx.createOscillator();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(84, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.45);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.38 * intensity, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    sub.connect(sg);
    sg.connect(this.masterGain!);
    sub.start(now);
    sub.stop(now + 0.52);
  }

  private playTakedownBoom(): void {
    this.playSandBreach(1.0);
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    [220, 277.2, 329.6, 440].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.045);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now + i * 0.045);
      gain.gain.linearRampToValueAtTime(0.11, now + i * 0.045 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.045 + 0.5);
      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(now + i * 0.045);
      osc.stop(now + i * 0.045 + 0.55);
    });
  }

  private playSpiceBlowHorn(): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    [146.8, 220].forEach((freq) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.08, now + 0.25);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(now);
      osc.stop(now + 1.25);
    });
  }

  private playDeath(): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 1.2);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 260;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.3);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + 1.35);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
