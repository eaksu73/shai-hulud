import { ARENA_RADIUS, SURFACE_COLLISION_Y } from '../game/config.ts';
import type { TouchJoystickVisual } from '../game/input.ts';
import type { GameState, RenderMode } from '../game/types.ts';

export interface HudCallbacks {
  onStart: () => void;
  onRestart: () => void;
  onResume: () => void;
  onReturnTitle: () => void;
  onSetMode: (mode: RenderMode) => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onToggleSelfCollision: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onTouchBoostChange: (active: boolean) => void;
}

export class HudController {
  private callbacks: HudCallbacks;
  private minimap: HTMLCanvasElement;
  private mctx: CanvasRenderingContext2D;

  private hudEl: HTMLElement;
  private titleEl: HTMLElement;
  private pauseEl: HTMLElement;
  private gameOverEl: HTMLElement;
  private modeFlashEl: HTMLElement;

  private scoreEl: HTMLElement;
  private lengthEl: HTMLElement;
  private takedownsEl: HTMLElement;
  private crossingsEl: HTMLElement;
  private boostFillEl: HTMLElement;
  private boostPctEl: HTMLElement;
  private comboEl: HTMLElement;
  private alertEl: HTMLElement;

  private btnMode2d: HTMLButtonElement;
  private btnMode3d: HTMLButtonElement;
  private titleMode2d: HTMLButtonElement;
  private titleMode3d: HTMLButtonElement;
  private btnPauseMode: HTMLButtonElement;
  private muteIconEl: HTMLElement;
  private touchBoostBtn: HTMLButtonElement;
  private touchJoystickEl: HTMLElement;
  private touchJoystickKnobEl: HTMLElement;

  private selfColBtn: HTMLButtonElement;
  private selfColLabel: HTMLElement;
  private audioBtn: HTMLButtonElement;
  private audioLabel: HTMLElement;
  private titleBestEl: HTMLElement;

  private goReasonEl: HTMLElement;
  private goScoreEl: HTMLElement;
  private goBestEl: HTMLElement;
  private goLengthEl: HTMLElement;
  private goTakedownsEl: HTMLElement;
  private goCrossingsEl: HTMLElement;

  private lastScore = -1;
  private lastLength = -1;
  private lastTakedowns = -1;
  private lastCrossings = -1;
  private lastBoostPct = -1;
  private lastCombo = -1;
  private lastAlertText = '';
  private lastStatus = '';
  private radarBg: HTMLCanvasElement | null = null;
  private lastRadarDraw = -Infinity;
  private radarIntervalMs: number;
  private pendingJoystick: TouchJoystickVisual | null = null;
  private joystickDirty = false;

  constructor(callbacks: HudCallbacks) {
    this.callbacks = callbacks;
    // Radar redraw cadence: ~30 Hz on desktop, ~15 Hz on touch devices (each redraw = 2D canvas re-upload)
    const coarse = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
    this.radarIntervalMs = coarse ? 66 : 33;

    this.minimap = document.getElementById('minimap') as HTMLCanvasElement;
    const mctx = this.minimap.getContext('2d');
    if (!mctx) throw new Error('Could not initialize minimap canvas');
    this.mctx = mctx;

    this.hudEl = document.getElementById('hud')!;
    this.titleEl = document.getElementById('title-overlay')!;
    this.pauseEl = document.getElementById('pause-overlay')!;
    this.gameOverEl = document.getElementById('gameover-overlay')!;
    this.modeFlashEl = document.getElementById('mode-flash')!;

    this.scoreEl = document.getElementById('hud-score')!;
    this.lengthEl = document.getElementById('hud-length')!;
    this.takedownsEl = document.getElementById('hud-takedowns')!;
    this.crossingsEl = document.getElementById('hud-crossings')!;
    this.boostFillEl = document.getElementById('hud-boost-fill')!;
    this.boostPctEl = document.getElementById('hud-boost-pct')!;
    this.comboEl = document.getElementById('hud-combo')!;
    this.alertEl = document.getElementById('hud-alert')!;

    this.btnMode2d = document.getElementById('btn-mode-2d') as HTMLButtonElement;
    this.btnMode3d = document.getElementById('btn-mode-3d') as HTMLButtonElement;
    this.titleMode2d = document.getElementById('title-mode-2d') as HTMLButtonElement;
    this.titleMode3d = document.getElementById('title-mode-3d') as HTMLButtonElement;
    this.btnPauseMode = document.getElementById('btn-pause-mode') as HTMLButtonElement;
    this.muteIconEl = document.getElementById('mute-icon')!;
    this.touchBoostBtn = document.getElementById('btn-touch-boost') as HTMLButtonElement;
    this.touchJoystickEl = document.getElementById('touch-joystick')!;
    this.touchJoystickKnobEl = document.getElementById('touch-joystick-knob')!;

    this.selfColBtn = document.getElementById('toggle-self-collision') as HTMLButtonElement;
    this.selfColLabel = document.getElementById('self-collision-label')!;
    this.audioBtn = document.getElementById('toggle-audio') as HTMLButtonElement;
    this.audioLabel = document.getElementById('audio-label')!;
    this.titleBestEl = document.getElementById('title-best-score')!;

    this.goReasonEl = document.getElementById('go-reason')!;
    this.goScoreEl = document.getElementById('go-score')!;
    this.goBestEl = document.getElementById('go-best')!;
    this.goLengthEl = document.getElementById('go-length')!;
    this.goTakedownsEl = document.getElementById('go-takedowns')!;
    this.goCrossingsEl = document.getElementById('go-crossings')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    document.getElementById('btn-start')?.addEventListener('click', () => this.callbacks.onStart());
    document.getElementById('btn-retry')?.addEventListener('click', () => this.callbacks.onRestart());
    document.getElementById('btn-resume')?.addEventListener('click', () => this.callbacks.onResume());
    document.getElementById('btn-pause-restart')?.addEventListener('click', () => this.callbacks.onRestart());
    document.getElementById('btn-pause-title')?.addEventListener('click', () => this.callbacks.onReturnTitle());
    document.getElementById('btn-go-title')?.addEventListener('click', () => this.callbacks.onReturnTitle());
    document.getElementById('btn-pause')?.addEventListener('click', () => this.callbacks.onTogglePause());
    document.getElementById('btn-mute')?.addEventListener('click', () => this.callbacks.onToggleMute());
    document.getElementById('btn-zoom-in')?.addEventListener('click', () => this.callbacks.onZoomIn());
    document.getElementById('btn-zoom-out')?.addEventListener('click', () => this.callbacks.onZoomOut());

    const releaseBoost = (): void => {
      this.touchBoostBtn.classList.remove('pressed');
      this.callbacks.onTouchBoostChange(false);
    };
    this.touchBoostBtn.addEventListener(
      'touchstart',
      (e) => {
        if (e.cancelable) e.preventDefault();
      },
      { passive: false },
    );
    this.touchBoostBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        this.touchBoostBtn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore browsers that reject synthetic pointer capture
      }
      this.touchBoostBtn.classList.add('pressed');
      this.callbacks.onTouchBoostChange(true);
    });
    this.touchBoostBtn.addEventListener('pointerup', releaseBoost);
    this.touchBoostBtn.addEventListener('pointercancel', releaseBoost);
    this.touchBoostBtn.addEventListener('lostpointercapture', releaseBoost);

    this.btnMode2d.addEventListener('click', () => this.callbacks.onSetMode('2d'));
    this.btnMode3d.addEventListener('click', () => this.callbacks.onSetMode('3d'));
    this.titleMode2d.addEventListener('click', () => this.callbacks.onSetMode('2d'));
    this.titleMode3d.addEventListener('click', () => this.callbacks.onSetMode('3d'));
    this.btnPauseMode.addEventListener('click', () => {
      const next: RenderMode = this.btnMode3d.classList.contains('active') ? '2d' : '3d';
      this.callbacks.onSetMode(next);
    });

    this.selfColBtn.addEventListener('click', () => this.callbacks.onToggleSelfCollision());
    this.audioBtn.addEventListener('click', () => this.callbacks.onToggleMute());
  }

  public syncMode(mode: RenderMode, withFlash: boolean): void {
    this.btnMode2d.classList.toggle('active', mode === '2d');
    this.btnMode3d.classList.toggle('active', mode === '3d');
    this.btnMode2d.setAttribute('aria-pressed', String(mode === '2d'));
    this.btnMode3d.setAttribute('aria-pressed', String(mode === '3d'));
    this.titleMode2d.classList.toggle('active', mode === '2d');
    this.titleMode3d.classList.toggle('active', mode === '3d');
    this.titleMode2d.setAttribute('aria-pressed', String(mode === '2d'));
    this.titleMode3d.setAttribute('aria-pressed', String(mode === '3d'));
    this.btnPauseMode.textContent = mode === '3d' ? 'SWITCH TO 2D MODE' : 'SWITCH TO 3D MODE';

    if (withFlash) {
      this.modeFlashEl.classList.add('flash');
      void this.modeFlashEl.offsetWidth; // trigger reflow
      requestAnimationFrame(() => {
        this.modeFlashEl.classList.remove('flash');
      });
    }
  }

  public updateTouchJoystick(j: TouchJoystickVisual): void {
    // Batch DOM transform writes to once per animation frame (avoids 120Hz style thrashing on ProMotion iPhones)
    this.pendingJoystick = j;
    this.joystickDirty = true;
  }

  private flushTouchJoystick(): void {
    if (!this.joystickDirty || !this.pendingJoystick) return;
    this.joystickDirty = false;
    const j = this.pendingJoystick;
    this.touchJoystickEl.classList.toggle('hidden', !j.visible);
    if (!j.visible) return;
    this.touchJoystickEl.style.transform = `translate3d(${j.originX}px, ${j.originY}px, 0) translate(-50%, -50%)`;
    const kx = j.knobX - j.originX;
    const ky = j.knobY - j.originY;
    this.touchJoystickKnobEl.style.transform = `translate3d(${kx}px, ${ky}px, 0)`;
  }

  public syncSettings(state: GameState): void {
    const sc = state.settings.selfCollision;
    this.selfColBtn.classList.toggle('active', sc);
    this.selfColBtn.setAttribute('aria-pressed', String(sc));
    this.selfColLabel.textContent = sc ? 'On' : 'Off';

    const audioOn = !state.settings.muted;
    this.audioBtn.classList.toggle('active', audioOn);
    this.audioBtn.setAttribute('aria-pressed', String(audioOn));
    this.audioLabel.textContent = audioOn ? 'On' : 'Off';
    this.muteIconEl.textContent = audioOn ? '♪' : '✕';
  }

  public update(state: GameState): void {
    this.flushTouchJoystick();
    if (state.status !== this.lastStatus) {
      this.lastStatus = state.status;
      this.lastRadarDraw = -Infinity;
      this.titleEl.classList.toggle('hidden', state.status !== 'TITLE');
      this.pauseEl.classList.toggle('hidden', state.status !== 'PAUSED');
      this.gameOverEl.classList.toggle('hidden', state.status !== 'GAME_OVER');
      this.hudEl.classList.toggle('hidden', state.status === 'TITLE');
      this.titleBestEl.textContent = String(state.bestScore);

      if (state.status === 'GAME_OVER') {
        this.goReasonEl.textContent = state.deathReason || 'Taken by the desert';
        this.goScoreEl.textContent = String(state.score);
        this.goBestEl.textContent = String(state.bestScore);
        this.goLengthEl.textContent = String(state.peakLength);
        this.goTakedownsEl.textContent = String(state.takedowns);
        this.goCrossingsEl.textContent = String(state.subSandCrossings);
      }
    }

    if (state.status === 'TITLE') {
      return;
    }

    if (state.score !== this.lastScore) {
      this.lastScore = state.score;
      this.scoreEl.textContent = String(state.score);
    }

    const len = Math.floor(state.player.targetLength);
    if (len !== this.lastLength) {
      this.lastLength = len;
      this.lengthEl.textContent = String(len);
    }

    if (state.takedowns !== this.lastTakedowns) {
      this.lastTakedowns = state.takedowns;
      this.takedownsEl.textContent = String(state.takedowns);
    }

    if (state.subSandCrossings !== this.lastCrossings) {
      this.lastCrossings = state.subSandCrossings;
      this.crossingsEl.textContent = String(state.subSandCrossings);
    }

    const boostPct = Math.round(state.player.boostEnergy);
    if (boostPct !== this.lastBoostPct) {
      this.lastBoostPct = boostPct;
      this.boostFillEl.style.transform = `scaleX(${boostPct / 100})`;
      this.boostPctEl.textContent = `${boostPct}%`;
      this.touchBoostBtn.style.setProperty('--boost-pct', `${boostPct}%`);
      this.touchBoostBtn.classList.toggle('depleted', boostPct < 5);
    }
    this.touchBoostBtn.classList.toggle('boosting', state.player.boosting);

    if (state.combo !== this.lastCombo) {
      this.lastCombo = state.combo;
      this.comboEl.classList.toggle('hidden', state.combo <= 1);
      this.comboEl.textContent = `×${state.combo}`;
    }

    const alertText = state.activeAlert?.text ?? '';
    if (alertText !== this.lastAlertText) {
      this.lastAlertText = alertText;
      this.alertEl.classList.toggle('hidden', !alertText);
      if (alertText && state.activeAlert) {
        this.alertEl.textContent = alertText;
        this.alertEl.className = `alert-banner ${state.activeAlert.tone}`;
      }
    }

    this.drawRadar(state);
  }

  private getRadarBackground(w: number, h: number): HTMLCanvasElement {
    if (this.radarBg && this.radarBg.width === w && this.radarBg.height === h) return this.radarBg;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const mapR = cx - 6;

    // Radar background disc
    const bg = ctx.createRadialGradient(cx, cy, 4, cx, cy, mapR);
    bg.addColorStop(0, 'rgba(38, 22, 10, 0.92)');
    bg.addColorStop(1, 'rgba(18, 10, 4, 0.96)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, mapR, 0, Math.PI * 2);
    ctx.fill();

    // Subtle concentric distance rings & crosshairs
    ctx.strokeStyle = 'rgba(245, 179, 89, 0.14)';
    ctx.lineWidth = 1;
    for (const frac of [0.33, 0.66]) {
      ctx.beginPath();
      ctx.arc(cx, cy, mapR * frac, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - mapR, cy);
    ctx.lineTo(cx + mapR, cy);
    ctx.moveTo(cx, cy - mapR);
    ctx.lineTo(cx, cy + mapR);
    ctx.stroke();

    this.radarBg = c;
    return c;
  }

  private drawRadar(state: GameState): void {
    const nowMs = performance.now();
    if (nowMs - this.lastRadarDraw < this.radarIntervalMs) return;
    this.lastRadarDraw = nowMs;

    const ctx = this.mctx;
    const w = this.minimap.width;
    const h = this.minimap.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const mapR = cx - 6;
    const scale = mapR / ARENA_RADIUS;

    ctx.clearRect(0, 0, w, h);
    // Static disc, rings & crosshair pre-rendered once
    ctx.drawImage(this.getRadarBackground(w, h), 0, 0);

    // Rotating subtle seismic sweep line
    const sweepAngle = (state.time * 1.4) % (Math.PI * 2);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweepAngle) * mapR, cy + Math.sin(sweepAngle) * mapR);
    ctx.stroke();

    // Spice Blow hotspots (cyan)
    ctx.fillStyle = 'rgba(56, 189, 248, 0.72)';
    for (const orb of state.spiceOrbs) {
      if (orb.kind !== 'blow' && orb.kind !== 'remains') continue;
      ctx.fillStyle = orb.kind === 'blow' ? 'rgba(56, 189, 248, 0.85)' : 'rgba(254, 240, 138, 0.7)';
      ctx.beginPath();
      ctx.arc(cx + orb.x * scale, cy + orb.z * scale, orb.kind === 'blow' ? 2.2 : 1.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Rival sandworms (surfaced = bright crisp arc, submerged = dashed faint ring!)
    for (const rival of state.rivals) {
      if (!rival.alive) continue;
      const segs = rival.segments;
      if (segs.length === 0) continue;

      const isSubmerged = rival.headY < SURFACE_COLLISION_Y;

      if (rival.burrowState === 'TELEGRAPH') {
        const pulse = 3.5 + Math.sin(state.time * 16) * 2.0;
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(cx + rival.x * scale, cy + rival.z * scale, pulse, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.save();
        ctx.beginPath();
        for (let i = 0; i < segs.length; i += 2) {
          const sx = cx + segs[i].x * scale;
          const sy = cy + segs[i].z * scale;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        if (isSubmerged) {
          ctx.setLineDash([2, 3]);
          ctx.strokeStyle = 'rgba(245, 179, 89, 0.42)';
          ctx.lineWidth = 1.6;
        } else {
          ctx.strokeStyle = rival.archetype === 'colossus' ? '#fbbf24' : rival.archetype === 'stalker' ? '#f87171' : '#f97316';
          ctx.lineWidth = rival.archetype === 'colossus' ? 3.2 : 2.3;
        }
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
      }
    }

    // Player chevron
    if (state.player.alive) {
      const px = cx + state.player.x * scale;
      const py = cy + state.player.z * scale;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(state.player.angle);
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(5.5, 0);
      ctx.lineTo(-4, -3.5);
      ctx.lineTo(-2, 0);
      ctx.lineTo(-4, 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Shield Wall rim border
    ctx.strokeStyle = 'rgba(245, 179, 89, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, mapR, 0, Math.PI * 2);
    ctx.stroke();
  }
}
