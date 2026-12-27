import { ARENA_RADIUS, SURFACE_COLLISION_Y } from '../game/config.ts';
import type { GameEvent, GameState, Worm, WormArchetype } from '../game/types.ts';
import type { IGameRenderer } from './renderer.ts';

const WORM_2D_PALETTES: Record<
  WormArchetype,
  { deepShadow: string; darkFlank: string; midBody: string; dorsalCrown: string; farRim: string }
> = {
  player: {
    deepShadow: '#120b06',
    darkFlank: '#291a10',
    midBody: '#462f1e',
    dorsalCrown: '#61442d',
    farRim: '#2e1e13',
  },
  forager: {
    deepShadow: '#120a05',
    darkFlank: '#2c180d',
    midBody: '#4d2d19',
    dorsalCrown: '#6a4026',
    farRim: '#331c10',
  },
  stalker: {
    deepShadow: '#0c0806',
    darkFlank: '#1b130f',
    midBody: '#2d2119',
    dorsalCrown: '#443328',
    farRim: '#1e1611',
  },
  colossus: {
    deepShadow: '#140e09',
    darkFlank: '#2e2217',
    midBody: '#4b3927',
    dorsalCrown: '#685038',
    farRim: '#34271b',
  },
};

interface Particle2D {
  x: number;
  z: number;
  vx: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  isPlume?: boolean;
}

interface FloatingText {
  x: number;
  z: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

interface CloakNode {
  x: number;
  z: number;
}

interface FurrowNode2D {
  x: number;
  z: number;
  angle: number;
  radius: number;
  age: number;
}

const MAX_FURROW_NODES_2D = 380;
const FURROW_LIFE_2D = 4.2;

export class Renderer2D implements IGameRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private sandPattern: CanvasPattern | null = null;
  private dustSprite: HTMLCanvasElement;
  private rockPoints: { x: number; z: number; size: number; angle: number }[] = [];
  private active = false;
  private width = 1280;
  private height = 720;
  private dpr = 1;

  private camX = 0;
  private camZ = 0;
  private camZoom = 7.2;
  private targetZoomFactor = 1.0;
  private currentZoomFactor = 1.0;
  private riderLean = 0;
  private shake = 0;
  private initializedCam = false;

  private particles: Particle2D[] = [];
  private texts: FloatingText[] = [];
  private cloakNodes: CloakNode[] = [];
  private furrows: FurrowNode2D[] = [];
  private furrowAccum = 0;
  private wakeAccum = 0;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-canvas canvas-2d';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context');
    }
    this.ctx = ctx;
    this.dustSprite = this.buildDustSprite();
    this.buildProceduralAssets();
  }

  private buildDustSprite(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const lobes = [
      { x: 32, y: 32, r: 28, a: 0.62 },
      { x: 22, y: 26, r: 20, a: 0.42 },
      { x: 42, y: 30, r: 19, a: 0.38 },
      { x: 30, y: 41, r: 18, a: 0.34 },
    ];
    for (const l of lobes) {
      const g = ctx.createRadialGradient(l.x, l.y, 2, l.x, l.y, l.r);
      g.addColorStop(0, `rgba(252, 224, 170, ${l.a})`);
      g.addColorStop(0.55, `rgba(226, 172, 102, ${l.a * 0.45})`);
      g.addColorStop(1, 'rgba(206, 144, 72, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(l.x, l.y, l.r, 0, Math.PI * 2);
      ctx.fill();
    }
    return c;
  }

  private buildProceduralAssets(): void {
    // Strictly seamless wind-swept Arrakis desert tile
    const tile = document.createElement('canvas');
    tile.width = 256;
    tile.height = 256;
    const tctx = tile.getContext('2d');
    if (tctx) {
      tctx.fillStyle = '#ca8f50';
      tctx.fillRect(0, 0, 256, 256);

      for (let y = 0; y < 256; y += 32) {
        const grad = tctx.createLinearGradient(0, y, 0, y + 32);
        grad.addColorStop(0, 'rgba(246, 200, 134, 0.22)');
        grad.addColorStop(0.45, 'rgba(196, 134, 70, 0.04)');
        grad.addColorStop(0.75, 'rgba(128, 72, 28, 0.16)');
        grad.addColorStop(1, 'rgba(246, 200, 134, 0.22)');
        tctx.fillStyle = grad;
        tctx.fillRect(0, y, 256, 32);
      }

      tctx.strokeStyle = 'rgba(255, 224, 170, 0.1)';
      tctx.lineWidth = 1.3;
      for (let row = 0; row < 12; row++) {
        const baseY = (row / 12) * 256;
        tctx.beginPath();
        for (let x = 0; x <= 256; x += 8) {
          const y = baseY + Math.sin((x / 256) * Math.PI * 2 + row * 0.9) * 4.5;
          if (x === 0) tctx.moveTo(x, y);
          else tctx.lineTo(x, y);
        }
        tctx.stroke();
      }

      for (let i = 0; i < 650; i++) {
        const sx = (i * 97.3) % 256;
        const sy = (i * 53.7) % 256;
        tctx.fillStyle = i % 3 === 0 ? 'rgba(255, 240, 200, 0.18)' : 'rgba(90, 48, 18, 0.14)';
        tctx.fillRect(sx, sy, 1.5, 1.5);
      }

      this.sandPattern = this.ctx.createPattern(tile, 'repeat');
    }

    const count = 92;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const jitter = Math.sin(i * 12.9898) * 1.8;
      const r = ARENA_RADIUS + 4.5 + jitter;
      this.rockPoints.push({
        x: Math.cos(a) * r,
        z: Math.sin(a) * r,
        size: 6.5 + Math.abs(Math.cos(i * 7.3)) * 5.2,
        angle: a + Math.sin(i * 3.1) * 0.4,
      });
    }
  }

  public mount(container: HTMLElement): void {
    container.appendChild(this.canvas);
    this.setActive(this.active);
  }

  public setActive(active: boolean): void {
    this.active = active;
    this.canvas.style.display = active ? 'block' : 'none';
  }

  public resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
  }

  public setZoom(zoomFactor: number): void {
    this.targetZoomFactor = zoomFactor;
  }

  private spawnBurst(
    x: number,
    z: number,
    count: number,
    color: string,
    speedMin: number,
    speedMax: number,
    sizeMin: number,
    sizeMax: number,
    lifeMin: number,
    lifeMax: number,
    isPlume = false,
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = speedMin + Math.random() * (speedMax - speedMin);
      const maxLife = lifeMin + Math.random() * (lifeMax - lifeMin);
      this.particles.push({
        x,
        z,
        vx: Math.cos(a) * spd,
        vz: Math.sin(a) * spd,
        life: maxLife,
        maxLife,
        size: sizeMin + Math.random() * (sizeMax - sizeMin),
        color,
        isPlume,
      });
    }
  }

  public handleEvents(events: GameEvent[], state: GameState): void {
    const player = state.player;
    for (const ev of events) {
      switch (ev.type) {
        case 'SPICE_COLLECT':
          this.spawnBurst(
            ev.x,
            ev.z,
            ev.kind === 'ambient' ? 6 : 12,
            ev.kind === 'blow' ? '#38bdf8' : '#fbbf24',
            3,
            12,
            0.35,
            0.9,
            0.3,
            0.55,
          );
          if (ev.value >= 25) {
            this.texts.push({
              x: ev.x,
              z: ev.z - 1.5,
              text: `+${ev.value}`,
              color: ev.kind === 'blow' ? '#7dd3fc' : '#fde68a',
              life: 0.75,
              maxLife: 0.75,
            });
          }
          break;
        case 'SUB_SAND_CROSSING':
          this.spawnBurst(ev.x, ev.z, 12, '#7dd3fc', 4, 14, 0.3, 0.75, 0.35, 0.65);
          this.spawnBurst(ev.x, ev.z, 5, '#f2c886', 2, 7, 2.2, 4.2, 0.7, 1.15, true);
          this.texts.push({
            x: ev.x,
            z: ev.z - 3,
            text: `SUB-SAND +${ev.bonus}`,
            color: '#7dd3fc',
            life: 1.15,
            maxLife: 1.15,
          });
          break;
        case 'WORM_DIVE':
          this.spawnBurst(ev.x, ev.z, 12, '#e0a968', 4, 12, 0.4, 1.1, 0.45, 0.85);
          this.spawnBurst(ev.x, ev.z, 7, '#f2c886', 2, 8, 2.8, 5.2, 0.8, 1.4, true);
          break;
        case 'WORM_BREACH': {
          this.spawnBurst(ev.x, ev.z, 24, '#f3ca8c', 6, 22, 0.5, 1.6, 0.5, 1.0);
          this.spawnBurst(ev.x, ev.z, 12, '#f6cf90', 3, 12, 3.6, 6.8, 0.9, 1.6, true);
          const dist = Math.hypot(ev.x - player.x, ev.z - player.z);
          if (dist < 75) {
            this.shake = Math.min(14, this.shake + (1 - dist / 75) * 9);
          }
          break;
        }
        case 'RIVAL_TAKEDOWN':
          this.spawnBurst(ev.x, ev.z, 34, '#fbbf24', 8, 28, 0.5, 1.8, 0.55, 1.15);
          this.spawnBurst(ev.x, ev.z, 14, '#f6cf90', 3, 14, 3.8, 7.2, 0.95, 1.7, true);
          this.shake = Math.min(16, this.shake + 11);
          this.texts.push({
            x: ev.x,
            z: ev.z - 3,
            text: `TAKEDOWN +${ev.bonus}`,
            color: '#fde047',
            life: 1.45,
            maxLife: 1.45,
          });
          break;
        case 'PLAYER_DEATH':
          this.spawnBurst(ev.x, ev.z, 40, '#f59e0b', 6, 28, 0.6, 2.0, 0.6, 1.3);
          this.shake = 16;
          break;
        case 'SPICE_BLOW':
          this.spawnBurst(ev.x, ev.z, 28, '#38bdf8', 5, 22, 0.5, 1.5, 0.6, 1.1);
          break;
      }
    }
  }

  public render(state: GameState, dt: number): void {
    if (!this.active) return;

    const ctx = this.ctx;
    const player = state.player;
    const clampedDt = Math.min(0.05, Math.max(0, dt));

    const lookAhead = state.status === 'TITLE' ? 4 : player.boosting ? 11 : 7;
    const targetX = player.x + Math.cos(player.angle) * lookAhead;
    const targetZ = player.z + Math.sin(player.angle) * lookAhead;
    this.currentZoomFactor += (this.targetZoomFactor - this.currentZoomFactor) * (1 - Math.exp(-7.5 * clampedDt));
    const responsiveBase = Math.min(this.width, this.height) / 92;
    const baseZoom = Math.max(6.2, Math.min(11.0, responsiveBase));
    const zoomedBase = baseZoom / this.currentZoomFactor;
    const targetZoom = state.status === 'TITLE' ? zoomedBase * 0.85 : player.boosting ? zoomedBase * 0.88 : zoomedBase;

    if (!this.initializedCam) {
      this.camX = targetX;
      this.camZ = targetZ;
      this.camZoom = targetZoom;
      this.initializedCam = true;
    } else {
      const follow = 1 - Math.exp(-5.8 * clampedDt);
      this.camX += (targetX - this.camX) * follow;
      this.camZ += (targetZ - this.camZ) * follow;
      this.camZoom += (targetZoom - this.camZoom) * (1 - Math.exp(-3.5 * clampedDt));
    }

    if (state.status !== 'PAUSED') {
      this.wakeAccum += clampedDt;
      if (this.wakeAccum >= 0.045) {
        this.wakeAccum = 0;
        if (player.alive) this.emitSandWake(player);
        for (const r of state.rivals) {
          if (r.headY >= SURFACE_COLLISION_Y) {
            this.emitSandWake(r);
          } else if (r.burrowState === 'TELEGRAPH') {
            this.spawnBurst(r.x, r.z, 2, '#f2c886', 1, 5, 2.2, 4.0, 0.55, 0.95, true);
          } else if (r.burrowState === 'SUBMERGED' || r.burrowState === 'DIVING') {
            this.emitSubmergedWake(r);
          }
        }
      }

      this.furrowAccum += clampedDt;
      if (this.furrowAccum >= 0.06) {
        this.furrowAccum = 0;
        const stamp = (w: Worm): void => {
          const seg = w.segments[3];
          if (!seg || seg.y < SURFACE_COLLISION_Y) return;
          this.furrows.push({
            x: seg.x,
            z: seg.z,
            angle: seg.angle,
            radius: seg.radius * 1.24,
            age: 0,
          });
          if (this.furrows.length > MAX_FURROW_NODES_2D) this.furrows.shift();
        };
        if (player.alive) stamp(player);
        for (const r of state.rivals) stamp(r);
      }

      for (let i = this.furrows.length - 1; i >= 0; i--) {
        this.furrows[i].age += clampedDt;
        if (this.furrows[i].age >= FURROW_LIFE_2D) this.furrows.splice(i, 1);
      }

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        if (p.isPlume) {
          p.x += (p.vx + 2.2) * clampedDt;
          p.z += (p.vz + 0.9) * clampedDt;
          p.vx *= 1 - 1.5 * clampedDt;
          p.vz *= 1 - 1.5 * clampedDt;
        } else {
          p.x += p.vx * clampedDt;
          p.z += p.vz * clampedDt;
          p.vx *= 1 - 2.6 * clampedDt;
          p.vz *= 1 - 2.6 * clampedDt;
        }
        p.life -= clampedDt;
        if (p.life <= 0) this.particles.splice(i, 1);
      }

      for (let i = this.texts.length - 1; i >= 0; i--) {
        const t = this.texts[i];
        t.z -= 5.2 * clampedDt;
        t.life -= clampedDt;
        if (t.life <= 0) this.texts.splice(i, 1);
      }

      const rawLean = Math.max(-1, Math.min(1, player.angularVel / Math.max(0.1, player.turnRate)));
      this.riderLean += (rawLean - this.riderLean) * (1 - Math.exp(-8.5 * clampedDt));
      this.updateCloak(player, clampedDt);
    }

    this.shake = Math.max(0, this.shake - 28 * clampedDt);
    const shakeX = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    const shakeY = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    ctx.fillStyle = '#3b2416';
    ctx.fillRect(0, 0, this.width, this.height);

    ctx.translate(this.width * 0.5 + shakeX, this.height * 0.5 + shakeY);
    ctx.scale(this.camZoom, this.camZoom);
    ctx.translate(-this.camX, -this.camZ);

    // 1. Desert floor
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, ARENA_RADIUS + 4, 0, Math.PI * 2);
    ctx.clip();

    if (this.sandPattern) {
      ctx.fillStyle = this.sandPattern;
      ctx.fillRect(
        this.camX - this.width / this.camZoom - 20,
        this.camZ - this.height / this.camZoom - 20,
        (this.width / this.camZoom) * 2 + 40,
        (this.height / this.camZoom) * 2 + 40,
      );
    } else {
      ctx.fillStyle = '#ca8f50';
      ctx.fillRect(-ARENA_RADIUS, -ARENA_RADIUS, ARENA_RADIUS * 2, ARENA_RADIUS * 2);
    }

    const sunGrad = ctx.createRadialGradient(-40, -60, 20, 0, 0, ARENA_RADIUS);
    sunGrad.addColorStop(0, 'rgba(255, 224, 155, 0.16)');
    sunGrad.addColorStop(0.7, 'rgba(180, 112, 48, 0.04)');
    sunGrad.addColorStop(1, 'rgba(84, 40, 16, 0.34)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(-ARENA_RADIUS - 10, -ARENA_RADIUS - 10, ARENA_RADIUS * 2 + 20, ARENA_RADIUS * 2 + 20);
    ctx.restore();

    // 2. Shield Wall Perimeter
    const playerDist = Math.hypot(player.x, player.z);
    const nearEdge = Math.max(0, (playerDist - (ARENA_RADIUS - 35)) / 35);
    ctx.beginPath();
    ctx.arc(0, 0, ARENA_RADIUS, 0, Math.PI * 2);
    ctx.strokeStyle = nearEdge > 0.1
      ? `rgba(249, 115, 22, ${0.45 + nearEdge * 0.5})`
      : 'rgba(120, 62, 26, 0.5)';
    ctx.lineWidth = nearEdge > 0.1 ? 1.8 : 1.1;
    ctx.stroke();

    for (const rock of this.rockPoints) {
      if (
        Math.abs(rock.x - this.camX) > this.width / this.camZoom + 24 ||
        Math.abs(rock.z - this.camZ) > this.height / this.camZoom + 24
      ) {
        continue;
      }
      ctx.save();
      ctx.translate(rock.x, rock.z);
      ctx.rotate(rock.angle);
      ctx.fillStyle = '#4f3322';
      ctx.beginPath();
      ctx.moveTo(-rock.size * 0.7, -rock.size * 0.5);
      ctx.lineTo(rock.size * 0.55, -rock.size * 0.6);
      ctx.lineTo(rock.size * 0.8, rock.size * 0.2);
      ctx.lineTo(0, rock.size * 0.75);
      ctx.lineTo(-rock.size * 0.75, rock.size * 0.35);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#754e34';
      ctx.beginPath();
      ctx.moveTo(-rock.size * 0.7, -rock.size * 0.5);
      ctx.lineTo(rock.size * 0.3, -rock.size * 0.45);
      ctx.lineTo(-rock.size * 0.2, rock.size * 0.2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 2b. Persistent carved sand furrows behind surfaced worms
    this.drawSandFurrows(ctx);

    // 3. Realistic liquid-sand displaced wave ridges for submerged rivals
    for (const rival of state.rivals) {
      this.drawSubmergedWorm(ctx, rival, state.time);
    }

    // 4. Seismic boiling sand rings for telegraphing breaches
    for (const rival of state.rivals) {
      if (rival.burrowState === 'TELEGRAPH') {
        this.drawTelegraphWarning(ctx, rival, state.time);
      }
    }

    // 5. Spice Orbs
    this.drawSpiceOrbs(ctx, state);

    // 6. Crisp sand grains (underneath dust clouds)
    for (const p of this.particles) {
      if (p.isPlume) continue;
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = alpha * 0.78;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.z, p.size * (0.6 + (1 - alpha) * 0.7), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 7. Surfaced rival worms
    for (const rival of state.rivals) {
      this.drawSurfacedWorm(ctx, rival, state.time);
    }

    // 8. Player sandworm + high-contrast hooded Fremen rider
    if (player.alive) {
      this.drawSurfacedWorm(ctx, player, state.time);
      this.drawFremenRider(ctx, player);
    }

    // 9. Soft backlit volumetric dust-plume veil draping over the worm wakes
    for (const p of this.particles) {
      if (!p.isPlume) continue;
      const t = 1 - p.life / p.maxLife;
      const alpha = Math.sin(Math.min(1, p.life / p.maxLife) * Math.PI * 0.5) * 0.52;
      const size = p.size * (0.75 + t * 1.15);
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.drawImage(this.dustSprite, p.x - size, p.z - size, size * 2, size * 2);
    }
    ctx.globalAlpha = 1;

    // 10. Floating callouts
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of this.texts) {
      const alpha = Math.min(1, (t.life / t.maxLife) * 1.4);
      ctx.globalAlpha = alpha;
      ctx.font = '700 2.6px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(20, 10, 4, 0.78)';
      ctx.fillText(t.text, t.x + 0.16, t.z + 0.16);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.z);
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  private emitSandWake(worm: Worm): void {
    const side = Math.random() < 0.5 ? 1 : -1;
    const perp = worm.angle + side * Math.PI * 0.5;
    const backX = -Math.cos(worm.angle);
    const backZ = -Math.sin(worm.angle);
    const wx = worm.x + Math.cos(perp) * worm.radius * 1.15;
    const wz = worm.z + Math.sin(perp) * worm.radius * 1.15;

    // Cascading sand grains
    this.particles.push({
      x: wx,
      z: wz,
      vx: Math.cos(perp) * (worm.boosting ? 8.5 : 4.8) + backX * 2.5,
      vz: Math.sin(perp) * (worm.boosting ? 8.5 : 4.8) + backZ * 2.5,
      life: 0.44,
      maxLife: 0.44,
      size: worm.radius * 0.28,
      color: worm.boosting ? '#f7d8a3' : '#e0ab6c',
      isPlume: false,
    });

    // Soft backlit dust cloud billowing off plowed flank
    this.particles.push({
      x: wx + backX * 1.5,
      z: wz + backZ * 1.5,
      vx: Math.cos(perp) * (worm.boosting ? 4.2 : 2.3) + backX * 1.4,
      vz: Math.sin(perp) * (worm.boosting ? 4.2 : 2.3) + backZ * 1.4,
      life: worm.boosting ? 1.1 : 0.85,
      maxLife: worm.boosting ? 1.1 : 0.85,
      size: worm.radius * (worm.boosting ? 2.4 : 1.85),
      color: '#f2c886',
      isPlume: true,
    });
  }

  private emitSubmergedWake(worm: Worm): void {
    const side = Math.random() < 0.5 ? 1 : -1;
    const perp = worm.angle + side * Math.PI * 0.5;
    this.particles.push({
      x: worm.x + Math.cos(perp) * worm.radius * 0.85,
      z: worm.z + Math.sin(perp) * worm.radius * 0.85,
      vx: Math.cos(perp) * 1.8 - Math.cos(worm.angle) * 1.2,
      vz: Math.sin(perp) * 1.8 - Math.sin(worm.angle) * 1.2,
      life: 0.85,
      maxLife: 0.85,
      size: worm.radius * 1.65,
      color: '#ebbc76',
      isPlume: true,
    });
  }

  private drawSandFurrows(ctx: CanvasRenderingContext2D): void {
    if (this.furrows.length === 0) return;
    const viewW = this.width / this.camZoom + 14;
    const viewH = this.height / this.camZoom + 14;
    for (let i = 0; i < this.furrows.length; i++) {
      const f = this.furrows[i];
      if (Math.abs(f.x - this.camX) > viewW || Math.abs(f.z - this.camZ) > viewH) continue;
      const fade = Math.max(0, 1 - f.age / FURROW_LIFE_2D);
      ctx.save();
      ctx.translate(f.x, f.z);
      ctx.rotate(f.angle);

      // Sunlit displaced sand banks flanking the plowed trench
      ctx.fillStyle = `rgba(246, 204, 138, ${fade * 0.25})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, f.radius * 0.9, f.radius * 1.55, 0, 0, Math.PI * 2);
      ctx.fill();

      // Recessed dark trough
      ctx.fillStyle = `rgba(72, 34, 12, ${fade * 0.3})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, f.radius * 0.8, f.radius * 0.88, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawSubmergedWorm(ctx: CanvasRenderingContext2D, worm: Worm, time: number): void {
    const segs = worm.segments;
    // Check if any segment is submerged
    let hasSubmerged = false;
    for (let i = 0; i < segs.length; i++) {
      if (segs[i].y < SURFACE_COLLISION_Y) {
        hasSubmerged = true;
        break;
      }
    }
    if (!hasSubmerged) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Soft displaced leeward sand slope (southeast shadow offset)
    ctx.beginPath();
    let started = false;
    for (let i = segs.length - 1; i >= 0; i--) {
      const seg = segs[i];
      if (seg.y >= SURFACE_COLLISION_Y) {
        if (started) { ctx.stroke(); ctx.beginPath(); started = false; }
        continue;
      }
      if (!started) { ctx.moveTo(seg.x + 1.1, seg.z + 1.3); started = true; }
      else ctx.lineTo(seg.x + 1.1, seg.z + 1.3);
    }
    if (started) {
      ctx.strokeStyle = 'rgba(82, 38, 12, 0.24)';
      ctx.lineWidth = worm.radius * 2.55;
      ctx.stroke();
    }

    // Soft windward sunlit displaced sand ridge (northwest crest offset)
    ctx.beginPath();
    started = false;
    for (let i = segs.length - 1; i >= 0; i--) {
      const seg = segs[i];
      if (seg.y >= SURFACE_COLLISION_Y) {
        if (started) { ctx.stroke(); ctx.beginPath(); started = false; }
        continue;
      }
      if (!started) { ctx.moveTo(seg.x - 0.55, seg.z - 0.65); started = true; }
      else ctx.lineTo(seg.x - 0.55, seg.z - 0.65);
    }
    if (started) {
      ctx.strokeStyle = 'rgba(248, 208, 144, 0.34)';
      ctx.lineWidth = worm.radius * 1.45;
      ctx.stroke();
    }

    // Broad organic dune-swell spine blending smoothly into desert floor
    ctx.beginPath();
    started = false;
    for (let i = segs.length - 1; i >= 0; i--) {
      const seg = segs[i];
      if (seg.y >= SURFACE_COLLISION_Y) {
        if (started) { ctx.stroke(); ctx.beginPath(); started = false; }
        continue;
      }
      if (!started) { ctx.moveTo(seg.x, seg.z); started = true; }
      else ctx.lineTo(seg.x, seg.z);
    }
    if (started) {
      ctx.strokeStyle = 'rgba(218, 160, 92, 0.36)';
      ctx.lineWidth = worm.radius * 2.1;
      ctx.stroke();
    }

    // Subtle concentric liquid-sand tremor ripples radiating from the buried bow (like vibrating sand!)
    const head = segs[0];
    if (head && head.y < SURFACE_COLLISION_Y) {
      for (let w = 0; w < 2; w++) {
        const phase = (time * 1.6 + w * 0.5) % 1;
        const rx = head.radius * (1.2 + phase * 3.2);
        ctx.strokeStyle = `rgba(248, 212, 152, ${(1 - phase) * 0.38})`;
        ctx.lineWidth = 0.28;
        ctx.beginPath();
        ctx.ellipse(head.x, head.z, rx, rx * 0.85, head.angle, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  private drawTelegraphWarning(ctx: CanvasRenderingContext2D, worm: Worm, time: number): void {
    const p = worm.telegraphProgress;
    const baseR = worm.radius * 2.5;
    ctx.save();
    ctx.translate(worm.x, worm.z);

    const blink = 0.2 + Math.abs(Math.sin(time * (7 + p * 12))) * 0.3;
    const grad = ctx.createRadialGradient(0, 0, 0.4, 0, 0, baseR + p * 4.2);
    grad.addColorStop(0, `rgba(240, 168, 72, ${blink * 0.72})`);
    grad.addColorStop(1, 'rgba(240, 168, 72, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, baseR + p * 4.2, 0, Math.PI * 2);
    ctx.fill();

    for (let i = 0; i < 3; i++) {
      const wave = (p * 2.1 + i / 3) % 1;
      ctx.beginPath();
      ctx.arc(0, 0, worm.radius * 0.9 + wave * worm.radius * 4.8, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(250, 180, 92, ${(1 - wave) * 0.82})`;
      ctx.lineWidth = 0.36;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0, 0, worm.radius * 2.0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 0.42;
    ctx.stroke();

    ctx.restore();
  }

  private drawSpiceOrbs(ctx: CanvasRenderingContext2D, state: GameState): void {
    const time = state.time;
    const viewW = this.width / this.camZoom + 10;
    const viewH = this.height / this.camZoom + 10;

    for (const orb of state.spiceOrbs) {
      if (Math.abs(orb.x - this.camX) > viewW || Math.abs(orb.z - this.camZ) > viewH) continue;
      const pulse = 1 + Math.sin(time * 4.2 + orb.pulsePhase) * 0.14;
      const r = orb.radius * pulse;
      const isBlue = orb.kind === 'blow';
      const isRemains = orb.kind === 'remains';

      const glow = ctx.createRadialGradient(orb.x, orb.z, r * 0.15, orb.x, orb.z, r * 2.6);
      if (isBlue) {
        glow.addColorStop(0, 'rgba(56, 189, 248, 0.85)');
        glow.addColorStop(0.5, 'rgba(14, 165, 233, 0.35)');
        glow.addColorStop(1, 'rgba(14, 165, 233, 0)');
      } else if (isRemains) {
        glow.addColorStop(0, 'rgba(254, 240, 138, 0.9)');
        glow.addColorStop(0.5, 'rgba(245, 158, 11, 0.42)');
        glow.addColorStop(1, 'rgba(245, 158, 11, 0)');
      } else {
        glow.addColorStop(0, 'rgba(251, 191, 36, 0.72)');
        glow.addColorStop(0.55, 'rgba(217, 119, 6, 0.25)');
        glow.addColorStop(1, 'rgba(217, 119, 6, 0)');
      }
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(orb.x, orb.z, r * 2.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(orb.x, orb.z);
      ctx.rotate(time * 0.9 + orb.pulsePhase);
      ctx.fillStyle = isBlue ? '#e0f2fe' : isRemains ? '#fef9c3' : '#fde68a';
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.9);
      ctx.lineTo(r * 0.75, 0);
      ctx.lineTo(0, r * 0.9);
      ctx.lineTo(-r * 0.75, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  private drawSurfacedWorm(ctx: CanvasRenderingContext2D, worm: Worm, time: number): void {
    const segs = worm.segments;
    const p = worm.colors;
    const p2d = WORM_2D_PALETTES[worm.archetype];
    const girth = 1.16;

    // Collect contiguous surfaced runs so diving/breaching worms clip cleanly at the sand surface
    const runs: { x: number; z: number; angle: number; r: number; idx: number }[][] = [];
    let currentRun: { x: number; z: number; angle: number; r: number; idx: number }[] = [];
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      if (seg.y >= SURFACE_COLLISION_Y) {
        currentRun.push({ x: seg.x, z: seg.z, angle: seg.angle, r: seg.radius * girth, idx: i });
      } else if (currentRun.length > 0) {
        if (currentRun.length >= 2) runs.push(currentRun);
        currentRun = [];
      }
    }
    if (currentRun.length >= 2) runs.push(currentRun);

    for (const run of runs) {
      const leftPts: { x: number; z: number }[] = [];
      const rightPts: { x: number; z: number }[] = [];
      for (let k = 0; k < run.length; k++) {
        const s = run[k];
        const perpX = -Math.sin(s.angle);
        const perpZ = Math.cos(s.angle);
        leftPts.push({ x: s.x + perpX * s.r, z: s.z + perpZ * s.r });
        rightPts.push({ x: s.x - perpX * s.r, z: s.z - perpZ * s.r });
      }

      const traceTubePath = (ox: number, oz: number, expand = 1.0): void => {
        ctx.beginPath();
        for (let k = 0; k < run.length; k++) {
          const s = run[k];
          const perpX = -Math.sin(s.angle);
          const perpZ = Math.cos(s.angle);
          const px = s.x + ox + perpX * s.r * expand;
          const pz = s.z + oz + perpZ * s.r * expand;
          if (k === 0) ctx.moveTo(px, pz);
          else ctx.lineTo(px, pz);
        }
        // Tapered closed point at tail end
        const tail = run[run.length - 1];
        ctx.lineTo(
          tail.x + ox - Math.cos(tail.angle) * tail.r * 1.15,
          tail.z + oz - Math.sin(tail.angle) * tail.r * 1.15,
        );
        for (let k = run.length - 1; k >= 0; k--) {
          const s = run[k];
          const perpX = -Math.sin(s.angle);
          const perpZ = Math.cos(s.angle);
          ctx.lineTo(s.x + ox - perpX * s.r * expand, s.z + oz - perpZ * s.r * expand);
        }
        ctx.closePath();
      };

      // 1. Subtle displaced sand banks + smooth tapered directional sunset shadow (zero scalloped bumps!)
      traceTubePath(0, 0, 1.24);
      ctx.fillStyle = 'rgba(244, 198, 130, 0.2)';
      ctx.fill();

      traceTubePath(1.15, 1.45, 1.02);
      ctx.fillStyle = 'rgba(24, 12, 4, 0.34)';
      ctx.fill();

      // 2. Smooth monolithic cylinder body (clipped so rings & stone scars are PURELY texture-perceived!)
      ctx.save();
      traceTubePath(0, 0, 1.0);
      ctx.clip();

      // Base cross-body cylindrical shading quads
      for (let k = 0; k < run.length - 1; k++) {
        const a = run[k];
        const b = run[k + 1];
        const pAx = -Math.sin(a.angle);
        const pAz = Math.cos(a.angle);
        const pBx = -Math.sin(b.angle);
        const pBz = Math.cos(b.angle);
        const avgR = Math.max(a.r, b.r) * 1.08;

        const mx = (a.x + b.x) * 0.5;
        const mz = (a.z + b.z) * 0.5;
        const grad = ctx.createLinearGradient(
          mx + pAx * avgR,
          mz + pAz * avgR,
          mx - pAx * avgR,
          mz - pAz * avgR,
        );
        grad.addColorStop(0.0, p2d.deepShadow);
        grad.addColorStop(0.24, p2d.darkFlank);
        grad.addColorStop(0.55, p2d.midBody);
        grad.addColorStop(0.84, p2d.dorsalCrown);
        grad.addColorStop(1.0, p2d.farRim);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(a.x + pAx * avgR * 1.15, a.z + pAz * avgR * 1.15);
        ctx.lineTo(b.x + pBx * avgR * 1.15, b.z + pBz * avgR * 1.15);
        ctx.lineTo(b.x - pBx * avgR * 1.15, b.z - pBz * avgR * 1.15);
        ctx.lineTo(a.x - pAx * avgR * 1.15, a.z - pAz * avgR * 1.15);
        ctx.closePath();
        ctx.fill();
      }

      // Close tail cap fill inside clip
      const tailS = run[run.length - 1];
      ctx.fillStyle = p2d.darkFlank;
      ctx.beginPath();
      ctx.arc(tailS.x, tailS.z, tailS.r * 1.5, 0, Math.PI * 2);
      ctx.fill();

      // Texture-perceived tight armored tectonic seams & ancient stone scars (zero geometric wobble!)
      for (let k = 1; k < run.length; k++) {
        const s = run[k];
        const perpX = -Math.sin(s.angle);
        const perpZ = Math.cos(s.angle);
        const backX = -Math.cos(s.angle) * s.r * 0.16;
        const backZ = -Math.sin(s.angle) * s.r * 0.16;

        // Narrow crisp recessed seam line
        ctx.strokeStyle = 'rgba(10, 6, 3, 0.65)';
        ctx.lineWidth = 0.24;
        ctx.beginPath();
        ctx.moveTo(s.x + perpX * s.r * 1.05, s.z + perpZ * s.r * 1.05);
        ctx.quadraticCurveTo(s.x + backX, s.z + backZ, s.x - perpX * s.r * 1.05, s.z - perpZ * s.r * 1.05);
        ctx.stroke();

        // Subtle sand-scoured leading bevel highlight right ahead of seam
        ctx.strokeStyle = 'rgba(148, 114, 78, 0.22)';
        ctx.lineWidth = 0.16;
        ctx.beginPath();
        ctx.moveTo(s.x + Math.cos(s.angle) * 0.24 + perpX * s.r * 0.9, s.z + Math.sin(s.angle) * 0.24 + perpZ * s.r * 0.9);
        ctx.quadraticCurveTo(
          s.x + Math.cos(s.angle) * 0.12,
          s.z + Math.sin(s.angle) * 0.12,
          s.x + Math.cos(s.angle) * 0.24 - perpX * s.r * 0.9,
          s.z + Math.sin(s.angle) * 0.24 - perpZ * s.r * 0.9,
        );
        ctx.stroke();

        // Subtle longitudinal plate fractures / scars
        const fOff = ((s.idx * 7) % 5 - 2) * 0.3;
        ctx.strokeStyle = s.idx % 2 === 0 ? 'rgba(12, 7, 4, 0.38)' : 'rgba(148, 114, 78, 0.2)';
        ctx.lineWidth = 0.13;
        ctx.beginPath();
        ctx.moveTo(s.x + perpX * s.r * fOff, s.z + perpZ * s.r * fOff);
        ctx.lineTo(
          s.x + perpX * s.r * (fOff + 0.08) - Math.cos(s.angle) * s.r * 0.65,
          s.z + perpZ * s.r * (fOff + 0.08) - Math.sin(s.angle) * s.r * 0.65,
        );
        ctx.stroke();
      }

      ctx.restore();
    }

    // 3. Flush straight-cut cylindrical bore maw (exact 1:1 tube width — ZERO bulbous/sphere head!)
    const head = segs[0];
    if (head && head.y >= SURFACE_COLLISION_Y) {
      const hr = head.radius * girth;
      ctx.save();
      ctx.translate(head.x, head.z);
      ctx.rotate(head.angle);

      // Boiling golden sand bow-wave plowed directly ahead of the flat armored rim
      const bowGrad = ctx.createRadialGradient(hr * 0.45, 0, hr * 0.08, hr * 0.55, 0, hr * 1.45);
      bowGrad.addColorStop(0, 'rgba(252, 222, 168, 0.58)');
      bowGrad.addColorStop(0.6, 'rgba(232, 178, 108, 0.22)');
      bowGrad.addColorStop(1, 'rgba(232, 178, 108, 0)');
      ctx.fillStyle = bowGrad;
      ctx.beginPath();
      ctx.ellipse(hr * 0.55, 0, hr * 0.9, hr * 1.42, 0, 0, Math.PI * 2);
      ctx.fill();

      // Straight-walled armored front rim cap matching tube sides seamlessly
      const rimGrad = ctx.createLinearGradient(0, -hr, 0, hr);
      rimGrad.addColorStop(0.0, p2d.dorsalCrown);
      rimGrad.addColorStop(0.45, p2d.midBody);
      rimGrad.addColorStop(0.82, p2d.darkFlank);
      rimGrad.addColorStop(1.0, p2d.deepShadow);
      ctx.fillStyle = rimGrad;
      ctx.beginPath();
      ctx.ellipse(0, 0, hr * 0.34, hr, 0, 0, Math.PI * 2);
      ctx.fill();

      // Deep pitch-black forward-facing cylindrical bore abyss
      const mawGrad = ctx.createRadialGradient(hr * 0.08, 0, hr * 0.04, hr * 0.08, 0, hr * 0.88);
      mawGrad.addColorStop(0.0, '#050201');
      mawGrad.addColorStop(0.76, p.mawInner);
      mawGrad.addColorStop(1.0, '#2c1a10');
      ctx.fillStyle = mawGrad;
      ctx.beginPath();
      ctx.ellipse(hr * 0.06, 0, hr * 0.26, hr * 0.88, 0, 0, Math.PI * 2);
      ctx.fill();

      // 40 razor-fine inward-angled ivory-amber baleen crysknife needles inside the flush rim
      const baleenCount = 40;
      const throb = Math.sin(time * (worm.boosting ? 11 : 4.5)) * 0.02;
      for (let t = 0; t < baleenCount; t++) {
        const a = (t / baleenCount) * Math.PI * 2;
        if (Math.cos(a) < -0.22) continue;
        const yOuter = Math.sin(a) * hr * 0.86;
        const xOuter = hr * 0.06 - Math.cos(a) * hr * 0.14;
        const yInner = Math.sin(a) * hr * (0.46 + throb);
        const xInner = hr * 0.06 + Math.cos(a) * hr * 0.16;
        ctx.strokeStyle = t % 2 === 0 ? 'rgba(235, 224, 204, 0.84)' : 'rgba(194, 172, 134, 0.56)';
        ctx.lineWidth = t % 2 === 0 ? 0.1 : 0.07;
        ctx.beginPath();
        ctx.moveTo(xOuter, yOuter);
        ctx.lineTo(xInner, yInner);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private updateCloak(player: Worm, dt: number): void {
    const rideIdx = Math.min(4, player.segments.length - 1);
    const anchor = player.segments[rideIdx] ?? player.segments[0];
    if (!anchor) return;
    if (this.cloakNodes.length === 0) {
      for (let i = 0; i < 6; i++) {
        this.cloakNodes.push({
          x: anchor.x - Math.cos(player.angle) * i * 0.7,
          z: anchor.z - Math.sin(player.angle) * i * 0.7,
        });
      }
    }

    const rightX = -Math.sin(anchor.angle);
    const rightZ = Math.cos(anchor.angle);
    this.cloakNodes[0].x = anchor.x - Math.cos(anchor.angle) * 0.28 + rightX * this.riderLean * anchor.radius * 0.48;
    this.cloakNodes[0].z = anchor.z - Math.sin(anchor.angle) * 0.28 + rightZ * this.riderLean * anchor.radius * 0.48;

    const segDist = 0.78;
    const flutter = Math.sin(performance.now() * 0.014) * (player.boosting ? 0.72 : 0.28);

    for (let i = 1; i < this.cloakNodes.length; i++) {
      const prev = this.cloakNodes[i - 1];
      const cur = this.cloakNodes[i];
      // Consistent world-space desert wind + slipstream pull + centrifugal whip during carves
      cur.x += (1.2 - Math.cos(anchor.angle) * (player.boosting ? 6.5 : 2.8)) * dt;
      cur.z += (0.5 - Math.sin(anchor.angle) * (player.boosting ? 6.5 : 2.8)) * dt;
      cur.x += rightX * (flutter * (i * 0.65) - this.riderLean * 2.2) * dt;
      cur.z += rightZ * (flutter * (i * 0.65) - this.riderLean * 2.2) * dt;

      const dx = cur.x - prev.x;
      const dz = cur.z - prev.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d > segDist) {
        cur.x = prev.x + (dx / d) * segDist;
        cur.z = prev.z + (dz / d) * segDist;
      }
    }
  }

  private drawFremenRider(ctx: CanvasRenderingContext2D, player: Worm): void {
    const rideIdx = Math.min(4, player.segments.length - 1);
    const hookIdx = Math.min(2, player.segments.length - 1);
    const rideSeg = player.segments[rideIdx];
    const hookSeg = player.segments[hookIdx];
    if (!rideSeg || !hookSeg) return;

    const hRightX = -Math.sin(hookSeg.angle);
    const hRightZ = Math.cos(hookSeg.angle);
    const seamShift = this.riderLean * hookSeg.radius * 0.16;
    const hookRightX = hookSeg.x + hRightX * (hookSeg.radius * 0.76 + seamShift);
    const hookRightZ = hookSeg.z + hRightZ * (hookSeg.radius * 0.76 + seamShift);
    const hookLeftX = hookSeg.x - hRightX * (hookSeg.radius * 0.76 - seamShift);
    const hookLeftZ = hookSeg.z - hRightZ * (hookSeg.radius * 0.76 - seamShift);

    const rFwdX = Math.cos(rideSeg.angle);
    const rFwdZ = Math.sin(rideSeg.angle);
    const rRightX = -Math.sin(rideSeg.angle);
    const rRightZ = Math.cos(rideSeg.angle);
    const leanLat = this.riderLean * rideSeg.radius * 0.52;
    const pullR = Math.max(0, this.riderLean);
    const pullL = Math.max(0, -this.riderLean);
    const handRightX = rideSeg.x + rRightX * (leanLat + 0.55) + rFwdX * (0.28 - pullR * 0.32 + pullL * 0.22);
    const handRightZ = rideSeg.z + rRightZ * (leanLat + 0.55) + rFwdZ * (0.28 - pullR * 0.32 + pullL * 0.22);
    const handLeftX = rideSeg.x + rRightX * (leanLat - 0.55) + rFwdX * (0.28 - pullL * 0.32 + pullR * 0.22);
    const handLeftZ = rideSeg.z + rRightZ * (leanLat - 0.55) + rFwdZ * (0.28 - pullL * 0.32 + pullR * 0.22);

    ctx.save();

    // Subtle pale sensitive membrane exposed beneath the pried dorsal plate
    ctx.strokeStyle = 'rgba(232, 201, 168, 0.7)';
    ctx.lineWidth = 0.42;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hookLeftX, hookLeftZ);
    ctx.lineTo(hookRightX, hookRightZ);
    ctx.stroke();

    // Twin tensioned Maker Hook reins from leaning hands directly to hooks (>= 2 rings behind head)
    ctx.strokeStyle = '#191411';
    ctx.lineWidth = 0.22;
    ctx.beginPath();
    ctx.moveTo(handLeftX, handLeftZ);
    ctx.lineTo(hookLeftX, hookLeftZ);
    ctx.moveTo(handRightX, handRightZ);
    ctx.lineTo(hookRightX, hookRightZ);
    ctx.stroke();

    // Steel Maker Hook tips
    ctx.fillStyle = '#e5e0d8';
    ctx.beginPath();
    ctx.arc(hookLeftX, hookLeftZ, 0.22, 0, Math.PI * 2);
    ctx.arc(hookRightX, hookRightZ, 0.22, 0, Math.PI * 2);
    ctx.fill();

    // Authentic Dune Fremen desert Jubba cloak (sand-taupe woven fabric billowing over charcoal stillsuit)
    if (this.cloakNodes.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(this.cloakNodes[0].x, this.cloakNodes[0].z);
      for (let i = 1; i < this.cloakNodes.length; i++) {
        ctx.lineTo(this.cloakNodes[i].x, this.cloakNodes[i].z);
      }
      ctx.strokeStyle = '#6d5c46';
      ctx.lineWidth = 1.9;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();

      ctx.strokeStyle = '#b49e7e';
      ctx.lineWidth = 1.15;
      ctx.stroke();
    }

    // Authentic Fremen desert rider: leaning into turns (+Y is RIGHT in rider-local frame!)
    ctx.translate(rideSeg.x, rideSeg.z);
    ctx.rotate(rideSeg.angle);

    const bootShiftY = this.riderLean * rideSeg.radius * 0.2;
    const torsoShiftY = this.riderLean * rideSeg.radius * 0.5;
    const headShiftY = this.riderLean * rideSeg.radius * 0.68;

    // Braced dark boots planted on the worm hide
    ctx.fillStyle = '#18191c';
    ctx.beginPath();
    ctx.ellipse(0.18, bootShiftY - 0.54, 0.34, 0.18, 0, 0, Math.PI * 2);
    ctx.ellipse(0.18, bootShiftY + 0.54, 0.34, 0.18, 0, 0, Math.PI * 2);
    ctx.fill();

    // Contact shadow offset under leaning body
    ctx.fillStyle = 'rgba(10, 6, 3, 0.48)';
    ctx.beginPath();
    ctx.ellipse(0.22, torsoShiftY + 0.26, 0.9, 1.15, this.riderLean * 0.24, 0, Math.PI * 2);
    ctx.fill();

    // Upper body translated & rotated into the turn direction
    ctx.save();
    ctx.translate(0, torsoShiftY);
    ctx.rotate(this.riderLean * 0.34);

    // Dark charcoal tactical stillsuit shoulders peeking beneath outer desert mantle
    ctx.fillStyle = '#232528';
    ctx.beginPath();
    ctx.ellipse(-0.14, 0, 0.62, 1.04, 0, 0, Math.PI * 2);
    ctx.fill();

    // Sand-taupe Jubba mantle draped across upper shoulders
    ctx.fillStyle = '#a89272';
    ctx.beginPath();
    ctx.ellipse(-0.22, 0, 0.5, 0.88, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Head leans slightly further into the carve apex
    ctx.save();
    ctx.translate(0.16, headShiftY);
    ctx.rotate(this.riderLean * 0.34);

    // Wrapped dusty sand-khaki headscarf (ishwan)
    ctx.fillStyle = '#cbb796';
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.66, 0.58, 0, 0, Math.PI * 2);
    ctx.fill();

    // Narrow shadowed eye slit + subtle Eyes of Ibad
    ctx.fillStyle = '#1e2022';
    ctx.beginPath();
    ctx.ellipse(0.34, 0, 0.16, 0.38, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(0.4, -0.17, 0.095, 0, Math.PI * 2);
    ctx.arc(0.4, 0.17, 0.095, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  public screenToWorldDirection(
    clientX: number,
    clientY: number,
    state: GameState,
  ): { dx: number; dz: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const wx = this.camX + (sx - this.width * 0.5) / this.camZoom;
    const wz = this.camZ + (sy - this.height * 0.5) / this.camZoom;
    const dx = wx - state.player.x;
    const dz = wz - state.player.z;
    if (dx * dx + dz * dz < 1.5) return null;
    return { dx, dz };
  }

  public dispose(): void {
    this.canvas.remove();
  }
}
