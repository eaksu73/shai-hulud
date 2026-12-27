import {
  ARENA_RADIUS,
  DIVE_RATE,
  EMERGE_DURATION,
  EMERGE_PEAK_Y,
  SUBMERGED_HEAD_Y,
  TELEGRAPH_DURATION,
  TELEGRAPH_HEAD_Y,
} from './config.ts';
import type { GameEvent, GameState, Worm } from './types.ts';

export function wrapAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function clampToArena(x: number, z: number, margin = 32): { x: number; z: number } {
  const maxR = ARENA_RADIUS - margin;
  const r = Math.hypot(x, z);
  if (r > maxR && r > 1e-4) {
    return { x: (x / r) * maxR, z: (z / r) * maxR };
  }
  return { x, z };
}

function findBestSpiceTarget(worm: Worm, state: GameState): { x: number; z: number } | null {
  let bestOrb = null;
  let bestScore = -Infinity;
  const maxCheckDist = worm.archetype === 'colossus' ? 110 : 75;

  for (let i = 0; i < state.spiceOrbs.length; i++) {
    const orb = state.spiceOrbs[i];
    const dist = Math.hypot(orb.x - worm.x, orb.z - worm.z);
    if (dist > maxCheckDist) continue;
    const priority = orb.kind === 'blow' ? 3.2 : orb.kind === 'remains' ? 2.4 : 1.0;
    const score = (orb.value * priority) / (dist + 10);
    if (score > bestScore) {
      bestScore = score;
      bestOrb = orb;
    }
  }

  return bestOrb ? { x: bestOrb.x, z: bestOrb.z } : null;
}

function pickCommittedDiveWaypoint(worm: Worm, state: GameState, rng: () => number): { x: number; z: number } {
  const player = state.player;
  if (worm.archetype === 'stalker' && player.alive && state.status === 'PLAYING') {
    // Snapshot a SINGLE fixed world-space point ahead/flanking the sector at dive time.
    // While submerged, the stalker NEVER updates this waypoint to shadow player turns!
    const dist = 36 + rng() * 20;
    const flank = (rng() < 0.5 ? 1 : -1) * (0.35 + rng() * 0.55);
    const snapshotAngle = player.angle + flank;
    return clampToArena(
      player.x + Math.cos(snapshotAngle) * dist,
      player.z + Math.sin(snapshotAngle) * dist,
      32,
    );
  }

  const spice = findBestSpiceTarget(worm, state);
  if (spice) {
    return clampToArena(spice.x, spice.z, 32);
  }

  // Independent sweeping world-space waypoint forward of current heading
  const roamAngle = wrapAngle(worm.angle + (rng() - 0.5) * 0.9);
  const dist = 48 + rng() * 38;
  return clampToArena(
    worm.x + Math.cos(roamAngle) * dist,
    worm.z + Math.sin(roamAngle) * dist,
    32,
  );
}

function chooseSurfaceTimer(worm: Worm, rng: () => number): number {
  if (worm.archetype === 'stalker') return 4.5 + rng() * 4.0;
  if (worm.archetype === 'colossus') return 7.5 + rng() * 4.5;
  return 5.5 + rng() * 5.0;
}

function chooseSubmergedTimer(worm: Worm, rng: () => number): number {
  if (worm.archetype === 'stalker') return 3.2 + rng() * 3.0;
  if (worm.archetype === 'colossus') return 3.8 + rng() * 2.8;
  return 2.8 + rng() * 3.5;
}

function smoothSpeed(worm: Worm, targetSpeed: number, rate: number, dt: number): void {
  const diff = targetSpeed - worm.speed;
  const maxStep = rate * dt;
  if (Math.abs(diff) <= maxStep) worm.speed = targetSpeed;
  else worm.speed += Math.sign(diff) * maxStep;
}

/**
 * Updates AI steering and burrow/telegraph/breach lifecycle for a rival sandworm.
 * Submerged worms commit to fixed world-space waypoints so they travel along
 * independent, physically coherent trajectories and never drift with the player.
 */
export function updateRivalAI(
  worm: Worm,
  state: GameState,
  dt: number,
  rng: () => number,
  emit: (event: GameEvent) => void,
): void {
  if (!worm.alive) return;

  const distFromCenter = Math.hypot(worm.x, worm.z);
  const player = state.player;
  const distToPlayer = Math.hypot(worm.x - player.x, worm.z - player.z);

  // --- 1. Burrow State Machine ---
  switch (worm.burrowState) {
    case 'SURFACE': {
      worm.headY = 0;
      smoothSpeed(worm, worm.baseSpeed, 22, dt);
      worm.burrowTimer -= dt;
      if (worm.burrowTimer <= 0 && distFromCenter < ARENA_RADIUS - 26) {
        worm.burrowState = 'DIVING';
        const wp = pickCommittedDiveWaypoint(worm, state, rng);
        worm.aiWaypointX = wp.x;
        worm.aiWaypointZ = wp.z;
        emit({
          type: 'WORM_DIVE',
          wormId: worm.id,
          x: worm.x,
          z: worm.z,
          archetype: worm.archetype,
        });
      }
      break;
    }

    case 'DIVING': {
      smoothSpeed(worm, worm.baseSpeed * 1.06, 20, dt);
      worm.headY -= DIVE_RATE * dt;
      if (worm.headY <= SUBMERGED_HEAD_Y) {
        worm.headY = SUBMERGED_HEAD_Y;
        worm.burrowState = 'SUBMERGED';
        worm.burrowTimer = chooseSubmergedTimer(worm, rng);
        if (worm.aiWaypointX === null || worm.aiWaypointZ === null) {
          const wp = pickCommittedDiveWaypoint(worm, state, rng);
          worm.aiWaypointX = wp.x;
          worm.aiWaypointZ = wp.z;
        }
      }
      break;
    }

    case 'SUBMERGED': {
      worm.headY = SUBMERGED_HEAD_Y;
      smoothSpeed(worm, worm.baseSpeed * (worm.archetype === 'stalker' ? 1.12 : 1.02), 16, dt);
      worm.burrowTimer -= dt;

      // Ensure a committed world-space waypoint exists (independent of player's ongoing turns)
      if (worm.aiWaypointX === null || worm.aiWaypointZ === null) {
        const wp = pickCommittedDiveWaypoint(worm, state, rng);
        worm.aiWaypointX = wp.x;
        worm.aiWaypointZ = wp.z;
      }

      // Fair surfacing rule: only begin telegraph inside safe arena margin and away from player head.
      // If too close to the player, simply keep gliding straight along its independent heading until clear.
      const safeFromWall = distFromCenter < ARENA_RADIUS - 26;
      const safeFromPlayer = !player.alive || state.status !== 'PLAYING' || distToPlayer >= 16;
      if (worm.burrowTimer <= 0 && safeFromWall && safeFromPlayer) {
        worm.burrowState = 'TELEGRAPH';
        worm.telegraphProgress = 0;
        worm.telegraphOriginX = worm.x;
        worm.telegraphOriginZ = worm.z;
        worm.headY = TELEGRAPH_HEAD_Y;
        worm.aiTargetAngle = worm.angle;
        emit({
          type: 'WORM_TELEGRAPH',
          wormId: worm.id,
          x: worm.x,
          z: worm.z,
          radius: worm.radius,
          archetype: worm.archetype,
        });
      }
      break;
    }

    case 'TELEGRAPH': {
      // Strictly non-colliding during telegraph warning window, heading locked for readable breach vector
      worm.headY = TELEGRAPH_HEAD_Y;
      smoothSpeed(worm, worm.baseSpeed * 0.55, 24, dt);
      worm.aiTargetAngle = worm.angle;
      worm.telegraphProgress = Math.min(1, worm.telegraphProgress + dt / TELEGRAPH_DURATION);
      if (worm.telegraphProgress >= 1) {
        worm.burrowState = 'EMERGING';
        worm.emergeProgress = 0;
        worm.aiWaypointX = null;
        worm.aiWaypointZ = null;
        emit({
          type: 'WORM_BREACH',
          wormId: worm.id,
          x: worm.x,
          z: worm.z,
          radius: worm.radius,
          archetype: worm.archetype,
        });
      }
      break;
    }

    case 'EMERGING': {
      worm.emergeProgress = Math.min(1, worm.emergeProgress + dt / EMERGE_DURATION);
      const t = worm.emergeProgress;
      // Dramatic breach arch: rises from TELEGRAPH_HEAD_Y -> EMERGE_PEAK_Y -> 0
      if (t < 0.45) {
        const u = t / 0.45;
        const eased = 1 - (1 - u) * (1 - u);
        worm.headY = TELEGRAPH_HEAD_Y + (EMERGE_PEAK_Y - TELEGRAPH_HEAD_Y) * eased;
        smoothSpeed(worm, worm.baseSpeed * 1.28, 36, dt);
      } else {
        const u = (t - 0.45) / 0.55;
        const eased = u * u * (3 - 2 * u);
        worm.headY = EMERGE_PEAK_Y * (1 - eased);
        smoothSpeed(worm, worm.baseSpeed * (1.28 - 0.28 * eased), 28, dt);
      }

      if (worm.emergeProgress >= 1) {
        worm.headY = 0;
        worm.burrowState = 'SURFACE';
        worm.burrowTimer = chooseSurfaceTimer(worm, rng);
        worm.speed = worm.baseSpeed;
      }
      break;
    }
  }

  // --- 2. Steering Logic ---
  const wallDangerDist = ARENA_RADIUS - 30;
  const isUnderground = worm.burrowState === 'DIVING' || worm.burrowState === 'SUBMERGED';

  if (worm.burrowState === 'TELEGRAPH') {
    // Locked straight heading during seismic telegraph
    worm.aiTargetAngle = worm.angle;
  } else if (distFromCenter > wallDangerDist) {
    const toCenter = Math.atan2(-worm.z, -worm.x);
    worm.aiTargetAngle = toCenter + (rng() - 0.5) * 0.22;
    worm.aiDecisionTimer = 0.25;
    if (isUnderground) {
      worm.aiWaypointX = Math.cos(toCenter) * 40;
      worm.aiWaypointZ = Math.sin(toCenter) * 40;
    }
  } else if (isUnderground) {
    // Purely follow committed world-space waypoint (never re-target the moving player!)
    if (worm.aiWaypointX !== null && worm.aiWaypointZ !== null) {
      const dx = worm.aiWaypointX - worm.x;
      const dz = worm.aiWaypointZ - worm.z;
      const distToWp = Math.hypot(dx, dz);
      if (distToWp < 18) {
        // Reached waypoint while still submerged -> glide onward to a new independent point ahead
        const forward = wrapAngle(worm.angle + (rng() - 0.5) * 0.65);
        const nextWp = clampToArena(
          worm.x + Math.cos(forward) * (50 + rng() * 30),
          worm.z + Math.sin(forward) * (50 + rng() * 30),
          32,
        );
        worm.aiWaypointX = nextWp.x;
        worm.aiWaypointZ = nextWp.z;
      }
      worm.aiTargetAngle = Math.atan2(worm.aiWaypointZ - worm.z, worm.aiWaypointX - worm.x);
    }
  } else {
    worm.aiDecisionTimer -= dt;
    if (worm.aiDecisionTimer <= 0) {
      worm.aiDecisionTimer = 0.4 + rng() * 0.5;
      if (
        worm.archetype === 'stalker' &&
        worm.burrowState === 'SURFACE' &&
        player.alive &&
        distToPlayer < 45 &&
        distToPlayer > 14 &&
        state.status === 'PLAYING'
      ) {
        const leadX = player.x + Math.cos(player.angle) * 14;
        const leadZ = player.z + Math.sin(player.angle) * 14;
        worm.aiTargetAngle = Math.atan2(leadZ - worm.z, leadX - worm.x);
      } else {
        const spice = findBestSpiceTarget(worm, state);
        if (spice) {
          worm.aiTargetAngle = Math.atan2(spice.z - worm.z, spice.x - worm.x);
        } else {
          worm.aiTargetAngle = wrapAngle(worm.angle + (rng() - 0.5) * 1.1);
        }
      }
    }

    if (worm.burrowState === 'SURFACE' && player.alive && worm.archetype === 'forager' && rng() < 0.08) {
      const aheadX = worm.x + Math.cos(worm.angle) * 10;
      const aheadZ = worm.z + Math.sin(worm.angle) * 10;
      for (let i = 0; i < player.segments.length; i += 3) {
        const seg = player.segments[i];
        if (Math.hypot(aheadX - seg.x, aheadZ - seg.z) < 7) {
          worm.aiTargetAngle = wrapAngle(worm.angle + (i % 2 === 0 ? 1.1 : -1.1));
          break;
        }
      }
    }
  }

  // Smooth weighty angular-velocity turning (especially heavy & sweeping when underground)
  const diff = wrapAngle(worm.aiTargetAngle - worm.angle);
  const turnMul =
    distFromCenter > wallDangerDist
      ? 1.45
      : worm.burrowState === 'TELEGRAPH'
        ? 0.0
        : isUnderground
          ? 0.55
          : 1.0;
  const maxTurnRate = worm.turnRate * turnMul;
  const desiredAngVel = Math.max(-maxTurnRate, Math.min(maxTurnRate, diff * 4.5));
  const angAccel = isUnderground ? 5.5 : 10.5;
  const angStep = angAccel * dt;
  const velDiff = desiredAngVel - worm.angularVel;
  if (Math.abs(velDiff) <= angStep) worm.angularVel = desiredAngVel;
  else worm.angularVel += Math.sign(velDiff) * angStep;

  worm.angle = wrapAngle(worm.angle + worm.angularVel * dt);
}
