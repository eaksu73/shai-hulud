import { updateRivalAI, wrapAngle } from './ai.ts';
import {
  AMBIENT_SPICE_COUNT,
  ARENA_RADIUS,
  BOOST_DRAIN_PER_SEC,
  BOOST_MIN_START,
  BOOST_PASSIVE_REGEN,
  COLOSSUS_SCORE_THRESHOLD,
  COLOSSUS_TAKEDOWN_BONUS,
  COMBO_DURATION,
  MAX_RIVALS,
  MIN_RIVALS,
  PATH_SAMPLE_STEP,
  PLAYER_ACCEL_RATE,
  PLAYER_ANGULAR_ACCEL,
  PLAYER_BASE_SPEED,
  PLAYER_BOOST_SPEED,
  PLAYER_DECEL_RATE,
  PLAYER_MAX_LENGTH,
  PLAYER_RADIUS,
  PLAYER_START_LENGTH,
  PLAYER_TURN_RATE,
  RIVAL_NAMES,
  SEGMENT_SPACING_RATIO,
  SPICE_BLOW_INTERVAL,
  SPICE_BLOW_ORB_COUNT,
  SUB_SAND_CROSSING_BONUS,
  SUB_SAND_CROSSING_COOLDOWN,
  SURFACE_COLLISION_Y,
  TAKEDOWN_BASE_BONUS,
  WORM_PALETTES,
} from './config.ts';
import type {
  GameEvent,
  GameSettings,
  GameState,
  InputState,
  PathSample,
  SpiceKind,
  SpiceOrb,
  Worm,
  WormArchetype,
} from './types.ts';

const BEST_SCORE_KEY = 'shai-hulud-best-score';

function loadBestScore(): number {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(BEST_SCORE_KEY);
      const parsed = raw ? Number(raw) : 0;
      return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return 0;
}

function saveBestScore(score: number): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(BEST_SCORE_KEY, String(Math.floor(score)));
    }
  } catch {
    // Ignore storage errors
  }
}

export function buildStraightPathHistory(
  x: number,
  z: number,
  y: number,
  angle: number,
  totalLengthArc: number,
): { history: PathSample[]; totalDist: number } {
  const history: PathSample[] = [];
  const step = PATH_SAMPLE_STEP;
  const count = Math.ceil(totalLengthArc / step) + 6;
  const dirX = Math.cos(angle);
  const dirZ = Math.sin(angle);

  // Oldest sample first, head sample last
  for (let i = count; i >= 0; i--) {
    const back = i * step;
    history.push({
      x: x - dirX * back,
      z: z - dirZ * back,
      y,
      dist: (count - i) * step,
    });
  }
  return { history, totalDist: count * step };
}

export function sampleWormSegments(worm: Worm): void {
  const count = Math.max(4, Math.floor(worm.targetLength));
  const spacing = worm.radius * SEGMENT_SPACING_RATIO;
  const history = worm.pathHistory;
  if (history.length === 0) return;

  const headDist = worm.totalDist;
  const segments = worm.segments;
  segments.length = count;

  let cursor = history.length - 1;
  let prevX = worm.x;
  let prevZ = worm.z;
  let prevAngle = worm.angle;

  for (let i = 0; i < count; i++) {
    const targetDist = headDist - i * spacing;

    let sx = history[0].x;
    let sz = history[0].z;
    let sy = history[0].y;

    if (i === 0) {
      sx = worm.x;
      sz = worm.z;
      sy = worm.headY;
    } else if (targetDist >= history[history.length - 1].dist) {
      // Interpolate smoothly between last committed sample and live head position
      const b = history[history.length - 1];
      const span = headDist - b.dist;
      const t = span > 1e-6 ? Math.max(0, Math.min(1, (targetDist - b.dist) / span)) : 1;
      sx = b.x + (worm.x - b.x) * t;
      sz = b.z + (worm.z - b.z) * t;
      sy = b.y + (worm.headY - b.y) * t;
    } else if (targetDist >= history[0].dist) {
      while (cursor > 0 && history[cursor - 1].dist > targetDist) {
        cursor--;
      }
      const b = history[cursor];
      const a = cursor > 0 ? history[cursor - 1] : b;
      const span = b.dist - a.dist;
      const t = span > 1e-6 ? Math.max(0, Math.min(1, (targetDist - a.dist) / span)) : 1;
      sx = a.x + (b.x - a.x) * t;
      sz = a.z + (b.z - a.z) * t;
      sy = a.y + (b.y - a.y) * t;
    }

    let angle = prevAngle;
    if (i > 0) {
      const dx = prevX - sx;
      const dz = prevZ - sz;
      if (dx * dx + dz * dz > 1e-5) {
        angle = Math.atan2(dz, dx);
      }
    } else {
      angle = worm.angle;
    }

    // Strictly uniform straight cylindrical bore-tube profile; taper cleanly only on final 22% tail
    let radius = worm.radius;
    const progress = i / Math.max(1, count - 1);
    if (progress > 0.78) {
      const tailT = (progress - 0.78) / 0.22;
      radius = worm.radius * (1 - 0.72 * tailT * tailT);
    }

    const existing = segments[i];
    if (existing) {
      existing.x = sx;
      existing.z = sz;
      existing.y = sy;
      existing.angle = angle;
      existing.radius = radius;
      existing.index = i;
    } else {
      segments[i] = { x: sx, z: sz, y: sy, angle, radius, index: i };
    }

    prevX = sx;
    prevZ = sz;
    prevAngle = angle;
  }
}

export class GameSimulation {
  public state: GameState;
  private rng: () => number;
  private events: GameEvent[] = [];
  private nextWormId = 1;
  private nextOrbId = 1;
  private spiceBlowTimer = SPICE_BLOW_INTERVAL * 0.55;
  private respawnTimers: number[] = [];

  constructor(settings?: Partial<GameSettings>, rng: () => number = Math.random) {
    this.rng = rng;
    const mergedSettings: GameSettings = {
      initialMode: settings?.initialMode ?? '3d',
      selfCollision: settings?.selfCollision ?? false,
      muted: settings?.muted ?? false,
    };
    this.state = this.createInitialState(mergedSettings, 'TITLE');
  }

  private createInitialState(settings: GameSettings, status: GameState['status']): GameState {
    this.nextWormId = 1;
    this.nextOrbId = 1;
    this.events = [];
    this.respawnTimers = [];
    this.spiceBlowTimer = SPICE_BLOW_INTERVAL * 0.55;

    const player = this.createPlayerWorm();
    const state: GameState = {
      status,
      time: 0,
      score: 0,
      bestScore: loadBestScore(),
      combo: 1,
      comboTimer: 0,
      takedowns: 0,
      subSandCrossings: 0,
      peakLength: Math.floor(player.targetLength),
      deathReason: '',
      arenaRadius: ARENA_RADIUS,
      player,
      rivals: [],
      spiceOrbs: [],
      activeAlert: null,
      settings: { ...settings },
    };

    // Populate initial ambient Spice across Arrakis
    for (let i = 0; i < AMBIENT_SPICE_COUNT; i++) {
      this.spawnAmbientSpice(state);
    }

    // Spawn initial rival sandworms at fair distances from the player
    for (let i = 0; i < MIN_RIVALS; i++) {
      const archetype: WormArchetype = i % 3 === 1 ? 'stalker' : 'forager';
      this.spawnRivalIntoState(state, archetype, i % 2 === 1);
    }

    return state;
  }

  private createPlayerWorm(): Worm {
    const startX = 0;
    const startZ = 0;
    const startAngle = -Math.PI / 2; // Heading North
    const spacing = PLAYER_RADIUS * SEGMENT_SPACING_RATIO;
    const { history, totalDist } = buildStraightPathHistory(
      startX,
      startZ,
      0,
      startAngle,
      PLAYER_START_LENGTH * spacing + 12,
    );

    const player: Worm = {
      id: this.nextWormId++,
      name: 'Muad-Dib',
      isPlayer: true,
      archetype: 'player',
      colors: WORM_PALETTES.player,
      burrowState: 'SURFACE',
      burrowTimer: 0,
      telegraphProgress: 0,
      emergeProgress: 0,
      headY: 0,
      x: startX,
      z: startZ,
      angle: startAngle,
      speed: PLAYER_BASE_SPEED,
      baseSpeed: PLAYER_BASE_SPEED,
      turnRate: PLAYER_TURN_RATE,
      angularVel: 0,
      radius: PLAYER_RADIUS,
      targetLength: PLAYER_START_LENGTH,
      totalDist,
      boosting: false,
      boostEnergy: 100,
      alive: true,
      pathHistory: history,
      segments: [],
      aiTargetAngle: startAngle,
      aiDecisionTimer: 0,
      aiWaypointX: null,
      aiWaypointZ: null,
      lastSubSandCrossTime: -10,
      telegraphOriginX: 0,
      telegraphOriginZ: 0,
    };
    sampleWormSegments(player);
    return player;
  }

  public spawnRival(
    archetype: Exclude<WormArchetype, 'player'> = 'forager',
    options?: { x?: number; z?: number; angle?: number; startSubmerged?: boolean; length?: number },
  ): Worm {
    return this.spawnRivalIntoState(this.state, archetype, options?.startSubmerged ?? false, options);
  }

  private spawnRivalIntoState(
    state: GameState,
    archetype: Exclude<WormArchetype, 'player'>,
    startSubmerged = false,
    options?: { x?: number; z?: number; angle?: number; length?: number },
  ): Worm {
    let x = options?.x;
    let z = options?.z;

    if (x === undefined || z === undefined) {
      for (let attempt = 0; attempt < 24; attempt++) {
        const ang = this.rng() * Math.PI * 2;
        const r = 42 + this.rng() * (ARENA_RADIUS - 68);
        const cx = Math.cos(ang) * r;
        const cz = Math.sin(ang) * r;
        if (Math.hypot(cx - state.player.x, cz - state.player.z) >= 48) {
          x = cx;
          z = cz;
          break;
        }
      }
      if (x === undefined || z === undefined) {
        x = 75;
        z = -55;
      }
    }

    const angle = options?.angle ?? Math.atan2(-z, -x) + (this.rng() - 0.5) * 1.1;
    const isColossus = archetype === 'colossus';
    const isStalker = archetype === 'stalker';
    const radius = isColossus ? 3.1 : isStalker ? 2.0 : 1.85;
    const baseSpeed = isColossus ? 16.5 : isStalker ? 21.5 : 19.0;
    const turnRate = isColossus ? 1.55 : isStalker ? 2.65 : 2.3;
    const length = options?.length ?? (isColossus ? 42 : isStalker ? 24 : 18 + Math.floor(this.rng() * 14));
    const headY = startSubmerged ? -1.0 : 0;
    const spacing = radius * SEGMENT_SPACING_RATIO;
    const { history, totalDist } = buildStraightPathHistory(x, z, headY, angle, length * spacing + 12);

    const names = RIVAL_NAMES[archetype];
    const name = names[Math.floor(this.rng() * names.length)];

    const worm: Worm = {
      id: this.nextWormId++,
      name,
      isPlayer: false,
      archetype,
      colors: WORM_PALETTES[archetype],
      burrowState: startSubmerged ? 'SUBMERGED' : 'SURFACE',
      burrowTimer: startSubmerged ? 1.5 + this.rng() * 3.5 : 4.5 + this.rng() * 6.5,
      telegraphProgress: 0,
      emergeProgress: 0,
      headY,
      x,
      z,
      angle,
      speed: baseSpeed,
      baseSpeed,
      turnRate,
      angularVel: 0,
      radius,
      targetLength: length,
      totalDist,
      boosting: false,
      boostEnergy: 100,
      alive: true,
      pathHistory: history,
      segments: [],
      aiTargetAngle: angle,
      aiDecisionTimer: 0.4 + this.rng() * 0.6,
      aiWaypointX: null,
      aiWaypointZ: null,
      lastSubSandCrossTime: -10,
      telegraphOriginX: x,
      telegraphOriginZ: z,
    };
    sampleWormSegments(worm);
    state.rivals.push(worm);
    return worm;
  }

  public addSpiceOrb(
    x: number,
    z: number,
    kind: SpiceKind = 'ambient',
    value = 10,
    radius = 0.85,
  ): SpiceOrb {
    const orb: SpiceOrb = {
      id: this.nextOrbId++,
      x,
      z,
      value,
      radius,
      kind,
      pulsePhase: this.rng() * Math.PI * 2,
      ttl: kind === 'ambient' ? undefined : 32,
    };
    this.state.spiceOrbs.push(orb);
    return orb;
  }

  private spawnAmbientSpice(state: GameState): void {
    const ang = this.rng() * Math.PI * 2;
    const r = Math.sqrt(this.rng()) * (ARENA_RADIUS - 14);
    const isRich = this.rng() < 0.14;
    state.spiceOrbs.push({
      id: this.nextOrbId++,
      x: Math.cos(ang) * r,
      z: Math.sin(ang) * r,
      value: isRich ? 25 : 10,
      radius: isRich ? 1.15 : 0.78,
      kind: 'ambient',
      pulsePhase: this.rng() * Math.PI * 2,
    });
  }

  private triggerSpiceBlow(): void {
    const ang = this.rng() * Math.PI * 2;
    const r = 20 + this.rng() * (ARENA_RADIUS - 62);
    const cx = Math.cos(ang) * r;
    const cz = Math.sin(ang) * r;

    for (let i = 0; i < SPICE_BLOW_ORB_COUNT; i++) {
      const a = (i / SPICE_BLOW_ORB_COUNT) * Math.PI * 2 + this.rng() * 0.4;
      const dist = 2 + this.rng() * 14;
      this.addSpiceOrb(
        cx + Math.cos(a) * dist,
        cz + Math.sin(a) * dist,
        'blow',
        35,
        1.25,
      );
    }

    this.state.activeAlert = {
      text: 'SPICE BLOW ERUPTED',
      tone: 'cyan',
      timeLeft: 3.4,
    };

    this.events.push({
      type: 'SPICE_BLOW',
      x: cx,
      z: cz,
      count: SPICE_BLOW_ORB_COUNT,
    });
  }

  public start(settings?: Partial<GameSettings>): void {
    const merged: GameSettings = {
      ...this.state.settings,
      ...settings,
    };
    this.state = this.createInitialState(merged, 'PLAYING');
  }

  public reset(settings?: Partial<GameSettings>, status: GameState['status'] = 'PLAYING'): void {
    const merged: GameSettings = {
      ...this.state.settings,
      ...settings,
    };
    this.state = this.createInitialState(merged, status);
  }

  public returnToTitle(): void {
    this.state = this.createInitialState(this.state.settings, 'TITLE');
  }

  public setPaused(paused: boolean): void {
    if (paused && this.state.status === 'PLAYING') {
      this.state.status = 'PAUSED';
    } else if (!paused && this.state.status === 'PAUSED') {
      this.state.status = 'PLAYING';
    }
  }

  public updateSettings(partial: Partial<GameSettings>): void {
    this.state.settings = { ...this.state.settings, ...partial };
  }

  public getState(): GameState {
    return this.state;
  }

  public drainEvents(): GameEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  private emit(event: GameEvent): void {
    this.events.push(event);
  }

  public step(dt: number, input: InputState): void {
    const state = this.state;
    if (state.status === 'PAUSED' || state.status === 'GAME_OVER') {
      return;
    }

    const clampedDt = Math.min(0.05, Math.max(0, dt));
    state.time += clampedDt;

    // Alert countdown
    if (state.activeAlert) {
      state.activeAlert.timeLeft -= clampedDt;
      if (state.activeAlert.timeLeft <= 0) {
        state.activeAlert = null;
      }
    }

    // Combo decay
    if (state.comboTimer > 0) {
      state.comboTimer -= clampedDt;
      if (state.comboTimer <= 0) {
        state.combo = 1;
        state.comboTimer = 0;
      }
    }

    // 1. Update player worm (ALWAYS stays on the surface)
    this.updatePlayer(clampedDt, input);

    // 2. Update rival sandworms (may dive, stay submerged, telegraph, breach)
    for (let i = state.rivals.length - 1; i >= 0; i--) {
      const rival = state.rivals[i];
      if (!rival.alive) {
        state.rivals.splice(i, 1);
        continue;
      }
      updateRivalAI(rival, state, clampedDt, this.rng, (ev) => this.emit(ev));
      this.advanceWorm(rival, clampedDt);
    }

    // 3. Spice ecosystem & magnetic pull
    this.updateSpice(clampedDt);

    // 4. Collisions (only fatal in PLAYING mode)
    if (state.status === 'PLAYING') {
      this.checkCollisions();
    } else if (state.status === 'TITLE') {
      // Gently keep rival count fresh during attract mode
      for (let i = state.rivals.length - 1; i >= 0; i--) {
        const r = state.rivals[i];
        if (Math.hypot(r.x, r.z) >= ARENA_RADIUS - r.radius) {
          r.angle = Math.atan2(-r.z, -r.x);
        }
      }
    }

    // 5. Rival population management & respawns
    this.updateRespawns(clampedDt);
  }

  private updatePlayer(dt: number, input: InputState): void {
    const player = this.state.player;
    // Absolute invariant: player worm ALWAYS stays on the surface.
    player.burrowState = 'SURFACE';
    player.headY = 0;

    if (!player.alive) return;

    if (this.state.status === 'TITLE') {
      // Cinematic figure-eight desert cruise for live title background
      const targetAngle = Math.atan2(
        Math.cos(this.state.time * 0.22) * 55 - player.z,
        Math.sin(this.state.time * 0.14) * 75 - player.x,
      );
      const diff = wrapAngle(targetAngle - player.angle);
      const maxTurn = player.turnRate * 0.55 * dt;
      const turnDelta = Math.max(-maxTurn, Math.min(maxTurn, diff));
      player.angularVel = dt > 1e-5 ? turnDelta / dt : 0;
      player.angle = wrapAngle(player.angle + turnDelta);
      player.boosting = false;
      player.speed = PLAYER_BASE_SPEED * 0.85;
      this.advanceWorm(player, dt);
      return;
    }

    // Steering with crisp but weighty angular velocity inertia
    let desiredAngVel = 0;
    if (input.steerWorldDir) {
      const { dx, dz } = input.steerWorldDir;
      if (dx * dx + dz * dz > 1e-4) {
        const targetAngle = Math.atan2(dz, dx);
        const diff = wrapAngle(targetAngle - player.angle);
        desiredAngVel = Math.max(-player.turnRate, Math.min(player.turnRate, diff * 7.5));
      }
    } else if (input.turnAxis !== 0) {
      desiredAngVel = input.turnAxis * player.turnRate;
    }

    const angStep = PLAYER_ANGULAR_ACCEL * dt;
    const angDiff = desiredAngVel - player.angularVel;
    if (Math.abs(angDiff) <= angStep) player.angularVel = desiredAngVel;
    else player.angularVel += Math.sign(angDiff) * angStep;
    player.angle = wrapAngle(player.angle + player.angularVel * dt);

    // Spice Boost with smooth acceleration & deceleration inertia
    const canBoost = player.boosting ? player.boostEnergy > 0.5 : player.boostEnergy >= BOOST_MIN_START;
    let targetSpeed = PLAYER_BASE_SPEED;
    if (input.boost && canBoost) {
      player.boosting = true;
      targetSpeed = PLAYER_BOOST_SPEED;
      player.boostEnergy = Math.max(0, player.boostEnergy - BOOST_DRAIN_PER_SEC * dt);
    } else {
      player.boosting = false;
      targetSpeed = PLAYER_BASE_SPEED;
      player.boostEnergy = Math.min(100, player.boostEnergy + BOOST_PASSIVE_REGEN * dt);
    }

    const speedRate = targetSpeed > player.speed ? PLAYER_ACCEL_RATE : PLAYER_DECEL_RATE;
    const speedStep = speedRate * dt;
    const speedDiff = targetSpeed - player.speed;
    if (Math.abs(speedDiff) <= speedStep) player.speed = targetSpeed;
    else player.speed += Math.sign(speedDiff) * speedStep;

    // Slight radius growth as player becomes a giant Shai-Hulud
    const lengthGrowth = Math.max(0, player.targetLength - PLAYER_START_LENGTH);
    player.radius = PLAYER_RADIUS + Math.min(0.85, lengthGrowth * 0.0085);

    this.advanceWorm(player, dt);
    const len = Math.floor(player.targetLength);
    if (len > this.state.peakLength) {
      this.state.peakLength = len;
    }
  }

  private advanceWorm(worm: Worm, dt: number): void {
    const moveDist = worm.speed * dt;
    worm.x += Math.cos(worm.angle) * moveDist;
    worm.z += Math.sin(worm.angle) * moveDist;
    worm.totalDist += moveDist;

    // Guarantee player head never deviates from surface
    if (worm.isPlayer) {
      worm.headY = 0;
      worm.burrowState = 'SURFACE';
    }

    const history = worm.pathHistory;
    const last = history[history.length - 1];
    // Strictly uniform immutable path sampling; live head tip is interpolated in sampleWormSegments
    if (!last || worm.totalDist - last.dist >= PATH_SAMPLE_STEP) {
      history.push({
        x: worm.x,
        z: worm.z,
        y: worm.headY,
        dist: worm.totalDist,
      });
    }

    // Trim unneeded older path samples
    const neededArc = (Math.floor(worm.targetLength) + 6) * (worm.radius * SEGMENT_SPACING_RATIO) + 12;
    const minKeepDist = worm.totalDist - neededArc;
    while (history.length > 2 && history[1].dist < minKeepDist) {
      history.shift();
    }

    sampleWormSegments(worm);
  }

  private updateSpice(dt: number): void {
    const state = this.state;
    const player = state.player;

    // Periodic Spice Blow eruptions during active play
    if (state.status === 'PLAYING') {
      this.spiceBlowTimer -= dt;
      if (this.spiceBlowTimer <= 0) {
        this.spiceBlowTimer = SPICE_BLOW_INTERVAL + this.rng() * 8;
        this.triggerSpiceBlow();
      }
    }

    // Replenish ambient Spice
    let ambientCount = 0;
    for (let i = state.spiceOrbs.length - 1; i >= 0; i--) {
      const orb = state.spiceOrbs[i];
      if (orb.kind === 'ambient') {
        ambientCount++;
      } else if (orb.ttl !== undefined) {
        orb.ttl -= dt;
        if (orb.ttl <= 0) {
          state.spiceOrbs.splice(i, 1);
          continue;
        }
      }

      // Magnetic attraction toward player head (surface-only)
      if (player.alive) {
        const dx = player.x - orb.x;
        const dz = player.z - orb.z;
        const dist = Math.hypot(dx, dz);
        const magnetRange = player.radius + orb.radius + 5.2;
        if (dist < magnetRange && dist > 0.01) {
          const pull = (1 - dist / magnetRange) * 28 * dt;
          orb.x += (dx / dist) * pull;
          orb.z += (dz / dist) * pull;
        }

        const collectRange = player.radius + orb.radius + 0.8;
        if (dist <= collectRange) {
          if (state.status === 'PLAYING') {
            this.collectSpiceByPlayer(orb);
          }
          state.spiceOrbs.splice(i, 1);
          continue;
        }
      }

      // Surfaced rivals can eat Spice too (makes desert ecosystem feel alive)
      let eatenByRival = false;
      for (let r = 0; r < state.rivals.length; r++) {
        const rival = state.rivals[r];
        if (!rival.alive || rival.headY < SURFACE_COLLISION_Y) continue;
        const dist = Math.hypot(rival.x - orb.x, rival.z - orb.z);
        if (dist <= rival.radius + orb.radius + 0.5) {
          rival.targetLength = Math.min(54, rival.targetLength + 0.35);
          eatenByRival = true;
          break;
        }
      }
      if (eatenByRival) {
        state.spiceOrbs.splice(i, 1);
      }
    }

    while (ambientCount < AMBIENT_SPICE_COUNT) {
      this.spawnAmbientSpice(state);
      ambientCount++;
    }
  }

  private collectSpiceByPlayer(orb: SpiceOrb): void {
    const state = this.state;
    const player = state.player;
    const pts = Math.round(orb.value * (1 + (state.combo - 1) * 0.25));
    state.score += pts;
    if (state.score > state.bestScore) {
      state.bestScore = state.score;
      saveBestScore(state.bestScore);
    }

    const growth = orb.kind === 'remains' ? 0.85 : orb.kind === 'blow' ? 0.75 : orb.value >= 25 ? 0.55 : 0.32;
    player.targetLength = Math.min(PLAYER_MAX_LENGTH, player.targetLength + growth);
    player.boostEnergy = Math.min(100, player.boostEnergy + (orb.value >= 25 ? 11 : 5));
    state.comboTimer = Math.max(state.comboTimer, COMBO_DURATION * 0.6);

    this.emit({
      type: 'SPICE_COLLECT',
      x: orb.x,
      z: orb.z,
      value: pts,
      kind: orb.kind,
      combo: state.combo,
    });
  }

  private checkCollisions(): void {
    const state = this.state;
    const player = state.player;
    if (!player.alive) return;

    // 1. Player vs Shield Wall perimeter
    if (Math.hypot(player.x, player.z) >= ARENA_RADIUS - player.radius) {
      this.killPlayer('Struck the Shield Wall cliffs');
      return;
    }

    // 2. Optional Classic Self-Collision
    if (state.settings.selfCollision) {
      for (let i = 10; i < player.segments.length; i++) {
        const seg = player.segments[i];
        const dist = Math.hypot(player.x - seg.x, player.z - seg.z);
        if (dist < (player.radius + seg.radius) * 0.68) {
          this.killPlayer('Broke your own coils');
          return;
        }
      }
    }

    // 3. Rival vs Wall, Player Head vs Rival Body, Rival Head vs Player Body
    for (let r = state.rivals.length - 1; r >= 0; r--) {
      const rival = state.rivals[r];
      if (!rival.alive) continue;

      // Rival wall check
      if (Math.hypot(rival.x, rival.z) >= ARENA_RADIUS - rival.radius) {
        this.killRival(rival, false);
        continue;
      }

      // Check Player Head against every Rival segment (surface vs submerged!)
      let playerDied = false;
      for (let i = 0; i < rival.segments.length; i++) {
        const seg = rival.segments[i];
        const dist = Math.hypot(player.x - seg.x, player.z - seg.z);
        const isSubmerged = seg.y < SURFACE_COLLISION_Y;

        if (isSubmerged) {
          // SAFE SUB-SAND CROSSING!
          if (dist < player.radius + seg.radius + 1.0) {
            if (state.time - rival.lastSubSandCrossTime >= SUB_SAND_CROSSING_COOLDOWN) {
              rival.lastSubSandCrossTime = state.time;
              state.subSandCrossings += 1;
              state.score += SUB_SAND_CROSSING_BONUS;
              if (state.score > state.bestScore) {
                state.bestScore = state.score;
                saveBestScore(state.bestScore);
              }
              this.emit({
                type: 'SUB_SAND_CROSSING',
                wormId: rival.id,
                x: player.x,
                z: player.z,
                bonus: SUB_SAND_CROSSING_BONUS,
              });
            }
          }
        } else {
          // LETHAL SURFACED COLLISION
          const hitDist = (player.radius + seg.radius) * 0.78;
          if (dist < hitDist) {
            this.killPlayer(`Collided with ${rival.name}`);
            playerDied = true;
            break;
          }
        }
      }
      if (playerDied) return;

      // Check Surfaced Rival Head against Player Body -> RIVAL TAKEDOWN!
      if (rival.headY >= SURFACE_COLLISION_Y) {
        for (let i = 1; i < player.segments.length; i++) {
          const pSeg = player.segments[i];
          const dist = Math.hypot(rival.x - pSeg.x, rival.z - pSeg.z);
          if (dist < (rival.radius + pSeg.radius) * 0.8) {
            this.killRival(rival, true);
            break;
          }
        }
      }
    }
  }

  private killRival(rival: Worm, byPlayer: boolean): void {
    rival.alive = false;
    const state = this.state;

    // Erupt surfaced segments into glowing Melange remains
    const step = byPlayer ? 2 : 3;
    for (let i = 0; i < rival.segments.length; i += step) {
      const seg = rival.segments[i];
      if (seg.y < SURFACE_COLLISION_Y - 0.25 && byPlayer === false) continue;
      const jitterX = (this.rng() - 0.5) * 2.2;
      const jitterZ = (this.rng() - 0.5) * 2.2;
      this.addSpiceOrb(
        seg.x + jitterX,
        seg.z + jitterZ,
        'remains',
        rival.archetype === 'colossus' ? 40 : 28,
        rival.archetype === 'colossus' ? 1.3 : 1.1,
      );
    }

    if (byPlayer) {
      state.takedowns += 1;
      state.combo = Math.min(8, state.combo + 1);
      state.comboTimer = COMBO_DURATION;
      const base = rival.archetype === 'colossus' ? COLOSSUS_TAKEDOWN_BONUS : TAKEDOWN_BASE_BONUS;
      const bonus = base * state.combo;
      state.score += bonus;
      if (state.score > state.bestScore) {
        state.bestScore = state.score;
        saveBestScore(state.bestScore);
      }
      state.player.boostEnergy = Math.min(100, state.player.boostEnergy + 35);
      state.activeAlert = {
        text: `${rival.name.toUpperCase()} DEFEATED  +${bonus}`,
        tone: 'amber',
        timeLeft: 2.8,
      };
      this.emit({
        type: 'RIVAL_TAKEDOWN',
        wormId: rival.id,
        x: rival.x,
        z: rival.z,
        bonus,
        archetype: rival.archetype,
        name: rival.name,
      });
    }

    this.respawnTimers.push(2.8 + this.rng() * 2.2);
  }

  private killPlayer(reason: string): void {
    const state = this.state;
    state.player.alive = false;
    state.status = 'GAME_OVER';
    state.deathReason = reason;
    if (state.score > state.bestScore) {
      state.bestScore = state.score;
      saveBestScore(state.bestScore);
    }
    this.emit({
      type: 'PLAYER_DEATH',
      x: state.player.x,
      z: state.player.z,
      reason,
    });
  }

  private updateRespawns(dt: number): void {
    const state = this.state;
    const desiredCount = Math.min(MAX_RIVALS, MIN_RIVALS + Math.floor(state.score / 700));

    for (let i = this.respawnTimers.length - 1; i >= 0; i--) {
      this.respawnTimers[i] -= dt;
      if (this.respawnTimers[i] <= 0) {
        this.respawnTimers.splice(i, 1);
      }
    }

    const totalScheduled = state.rivals.length + this.respawnTimers.length;
    if (totalScheduled < desiredCount) {
      const hasColossus = state.rivals.some((r) => r.archetype === 'colossus');
      let archetype: Exclude<WormArchetype, 'player'>;
      if (!hasColossus && state.score >= COLOSSUS_SCORE_THRESHOLD && this.rng() < 0.55) {
        archetype = 'colossus';
        state.activeAlert = {
          text: 'COLOSSUS APPROACHING',
          tone: 'danger',
          timeLeft: 3.5,
        };
      } else {
        archetype = this.rng() < 0.48 ? 'stalker' : 'forager';
      }
      this.spawnRivalIntoState(state, archetype, this.rng() < 0.6);
    }
  }
}
