import { describe, expect, it } from 'vitest';
import {
  ARENA_RADIUS,
  CAMERA_ZOOM_DEFAULT,
  CAMERA_ZOOM_MAX,
  CAMERA_ZOOM_MIN,
  FIXED_DT,
  PATH_SAMPLE_STEP,
  PLAYER_BASE_SPEED,
  PLAYER_BOOST_SPEED,
  PLAYER_START_LENGTH,
  SUB_SAND_CROSSING_BONUS,
  SURFACE_COLLISION_Y,
  TAKEDOWN_BASE_BONUS,
} from '../config.ts';
import { GameSimulation, buildStraightPathHistory, sampleWormSegments } from '../simulation.ts';
import { getDuneHeight, getDuneNormal } from '../terrain.ts';
import type { BurrowState, InputState } from '../types.ts';

function makeRng(seed = 12345): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const NEUTRAL_INPUT: InputState = {
  steerWorldDir: null,
  turnAxis: 0,
  boost: false,
};

function clearRivals(sim: GameSimulation): void {
  sim.state.rivals.length = 0;
}

describe('terrain', () => {
  it('returns deterministic bounded dune heights that flatten near the Shield Wall', () => {
    const h1 = getDuneHeight(15, -22);
    const h2 = getDuneHeight(15, -22);
    expect(h1).toBe(h2);
    expect(Math.abs(h1)).toBeLessThan(4.5);

    const rimH = getDuneHeight(ARENA_RADIUS + 4, 0);
    expect(Math.abs(rimH)).toBeLessThan(1e-6);

    const n = getDuneNormal(15, -22);
    expect(n.y).toBeGreaterThan(0.5);
    expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1, 5);
  });
});

describe('GameSimulation', () => {
  it('keeps the player sandworm strictly on the surface across steering and boosting', () => {
    const sim = new GameSimulation({ initialMode: '3d', selfCollision: false }, makeRng(42));
    sim.start();
    clearRivals(sim);

    for (let i = 0; i < 300; i++) {
      const input: InputState = {
        steerWorldDir: null,
        turnAxis: Math.sin(i * 0.05) > 0 ? 1 : -1,
        boost: i % 40 < 15,
      };
      sim.step(FIXED_DT, input);

      expect(sim.state.player.burrowState).toBe('SURFACE');
      expect(sim.state.player.headY).toBe(0);
      for (const seg of sim.state.player.segments) {
        expect(seg.y).toBe(0);
      }
    }
  });

  it('cycles AI rival worms through SURFACE -> DIVING -> SUBMERGED -> TELEGRAPH -> EMERGING -> SURFACE', () => {
    const sim = new GameSimulation({ initialMode: '3d', selfCollision: false }, makeRng(7));
    sim.start();
    clearRivals(sim);

    const rival = sim.spawnRival('forager', {
      x: 75,
      z: -20,
      angle: Math.PI * 0.5,
      startSubmerged: false,
      length: 18,
    });
    rival.burrowTimer = 0.05; // Trigger dive quickly

    const visited: BurrowState[] = [rival.burrowState];
    let sawSubmergedBodyPropagation = false;
    let sawTelegraphSafety = false;

    for (let i = 0; i < 1200; i++) {
      // Keep player far away so no random collision interrupts
      sim.state.player.x = -90;
      sim.state.player.z = 90;
      sim.state.player.angle = -Math.PI / 2;

      sim.step(FIXED_DT, NEUTRAL_INPUT);

      if (visited[visited.length - 1] !== rival.burrowState) {
        visited.push(rival.burrowState);
      }

      if (rival.burrowState === 'SUBMERGED') {
        expect(rival.headY).toBeLessThan(SURFACE_COLLISION_Y);
        if (rival.segments.every((s) => s.y < SURFACE_COLLISION_Y)) {
          sawSubmergedBodyPropagation = true;
        }
      }

      if (rival.burrowState === 'TELEGRAPH') {
        expect(rival.headY).toBeLessThan(SURFACE_COLLISION_Y);
        sawTelegraphSafety = true;
      }

      if (visited.length >= 6) break;
    }

    expect(visited.slice(0, 6)).toEqual([
      'SURFACE',
      'DIVING',
      'SUBMERGED',
      'TELEGRAPH',
      'EMERGING',
      'SURFACE',
    ]);
    expect(sawSubmergedBodyPropagation).toBe(true);
    expect(sawTelegraphSafety).toBe(true);
  });

  it('allows the player worm to safely ride over intersecting submerged rival segments and awards bonus', () => {
    const sim = new GameSimulation({ initialMode: '2d', selfCollision: false }, makeRng(99));
    sim.start();
    clearRivals(sim);
    sim.state.spiceOrbs.length = 0;

    // Player starts at (0, 0) heading North (-Z)
    // Place a fully submerged rival horizontally directly across (0, -6)
    const rival = sim.spawnRival('forager', {
      x: 15,
      z: -6,
      angle: 0, // tail trails left across x = 0 at z = -6
      startSubmerged: true,
      length: 22,
    });
    // Freeze rival diving/surfacing transition during crossing test
    rival.burrowTimer = 20;

    expect(rival.segments.every((s) => s.y < SURFACE_COLLISION_Y)).toBe(true);

    let crossedEvent = false;
    for (let i = 0; i < 45; i++) {
      sim.step(FIXED_DT, NEUTRAL_INPUT);
      const events = sim.drainEvents();
      if (events.some((e) => e.type === 'SUB_SAND_CROSSING' && e.bonus === SUB_SAND_CROSSING_BONUS)) {
        crossedEvent = true;
      }
    }

    expect(sim.state.status).toBe('PLAYING');
    expect(sim.state.player.alive).toBe(true);
    expect(crossedEvent).toBe(true);
    expect(sim.state.subSandCrossings).toBeGreaterThanOrEqual(1);
    expect(sim.state.score).toBeGreaterThanOrEqual(SUB_SAND_CROSSING_BONUS);
  });

  it('ends the run when player head collides with a surfaced rival segment', () => {
    const sim = new GameSimulation({ initialMode: '3d', selfCollision: false }, makeRng(11));
    sim.start();
    clearRivals(sim);

    // Place a surfaced rival body directly across player path (0, -5)
    const rival = sim.spawnRival('forager', {
      x: 16,
      z: -5,
      angle: 0,
      startSubmerged: false,
      length: 24,
    });
    rival.burrowTimer = 20;

    for (let i = 0; i < 40; i++) {
      sim.step(FIXED_DT, NEUTRAL_INPUT);
      if (sim.state.status === 'GAME_OVER') break;
    }

    expect(sim.state.status).toBe('GAME_OVER');
    expect(sim.state.player.alive).toBe(false);
    expect(sim.state.deathReason).toContain(rival.name);
  });

  it('keeps crossing during TELEGRAPH safe (head remains below SURFACE_COLLISION_Y)', () => {
    const sim = new GameSimulation({ initialMode: '3d', selfCollision: false }, makeRng(19));
    sim.start();
    clearRivals(sim);
    sim.state.spiceOrbs.length = 0;

    const rival = sim.spawnRival('stalker', {
      x: 0,
      z: -6,
      angle: 0,
      startSubmerged: true,
      length: 14,
    });
    rival.burrowState = 'TELEGRAPH';
    rival.telegraphProgress = 0.2;
    rival.headY = -0.45;
    // Rebuild path at telegraph elevation
    const built = buildStraightPathHistory(0, -6, -0.45, 0, 28);
    rival.pathHistory = built.history;
    rival.totalDist = built.totalDist;
    sampleWormSegments(rival);

    // Step across the telegraph zone well before breach completes (15 frames = 0.25s)
    for (let i = 0; i < 15; i++) {
      sim.step(FIXED_DT, NEUTRAL_INPUT);
    }

    expect(sim.state.status).toBe('PLAYING');
    expect(sim.state.player.alive).toBe(true);
    expect(sim.state.subSandCrossings).toBeGreaterThanOrEqual(1);
  });

  it('triggers Rival Takedown and spawns remains Spice when a surfaced rival crashes into player body', () => {
    const sim = new GameSimulation({ initialMode: '3d', selfCollision: false }, makeRng(55));
    sim.start();
    clearRivals(sim);
    sim.state.spiceOrbs.length = 0;

    // Player travels North (-Z) from (0, 0), body trails toward +Z (0, +10)
    // Spawn a surfaced rival heading West (-X) directly into player's mid-body at (0, +8)
    const rival = sim.spawnRival('forager', {
      x: 6,
      z: 8,
      angle: Math.PI, // West toward x=0
      startSubmerged: false,
      length: 16,
    });
    rival.burrowTimer = 20;

    let takedownBonus = 0;
    for (let i = 0; i < 30; i++) {
      sim.step(FIXED_DT, NEUTRAL_INPUT);
      const events = sim.drainEvents();
      const td = events.find((e) => e.type === 'RIVAL_TAKEDOWN');
      if (td && td.type === 'RIVAL_TAKEDOWN') {
        takedownBonus = td.bonus;
        break;
      }
    }

    expect(sim.state.status).toBe('PLAYING');
    expect(sim.state.takedowns).toBe(1);
    expect(takedownBonus).toBe(TAKEDOWN_BASE_BONUS * 2); // combo rose from 1 -> 2
    expect(sim.state.spiceOrbs.some((o) => o.kind === 'remains')).toBe(true);
  });

  it('grows the worm, increases score, and refills boost when collecting Spice', () => {
    const sim = new GameSimulation({ initialMode: '2d', selfCollision: false }, makeRng(77));
    sim.start();
    clearRivals(sim);
    sim.state.spiceOrbs.length = 0;

    sim.state.player.boostEnergy = 40;
    sim.addSpiceOrb(0, -5, 'blow', 35, 1.25);

    const startLen = sim.state.player.targetLength;
    expect(startLen).toBe(PLAYER_START_LENGTH);

    for (let i = 0; i < 20; i++) {
      sim.step(FIXED_DT, NEUTRAL_INPUT);
    }

    expect(sim.state.score).toBe(35);
    expect(sim.state.player.targetLength).toBeGreaterThan(startLen);
    expect(sim.state.player.boostEnergy).toBeGreaterThan(40);
  });

  it('respects the Classic Self-Collision toggle (off by default, lethal when on)', () => {
    const makeCoiledSim = (selfCollision: boolean): GameSimulation => {
      const sim = new GameSimulation({ initialMode: '2d', selfCollision }, makeRng(31));
      sim.start();
      clearRivals(sim);
      sim.state.spiceOrbs.length = 0;
      sim.state.player.targetLength = 42;
      // Shape a tight curve so player's own tail sits directly ahead of head
      const p = sim.state.player;
      p.x = 0;
      p.z = 0;
      p.angle = 0;
      p.pathHistory = [];
      // Put oldest samples far ahead at (3, 0) looping back to (0, 0)
      for (let i = 0; i <= 60; i++) {
        const theta = (i / 60) * Math.PI * 2;
        p.pathHistory.push({
          x: Math.cos(theta) * 5 + 5,
          z: Math.sin(theta) * 5,
          y: 0,
          dist: i * 0.6,
        });
      }
      // Make head sit near (0, 0) pointing straight into (5, 0) -> Wait, put segment index 15 at (1.5, 0)
      p.pathHistory[p.pathHistory.length - 1] = { x: 0, z: 0, y: 0, dist: 36.6 };
      p.totalDist = 36.6;
      sampleWormSegments(p);
      // Force segment 16 straight in front of player head
      p.segments[16].x = 2.0;
      p.segments[16].z = 0;
      return sim;
    };

    const simOff = makeCoiledSim(false);
    // Run collision check immediately via tiny step with segment forced ahead
    simOff.state.player.targetLength = 42;
    simOff.step(0.001, NEUTRAL_INPUT);
    expect(simOff.state.status).toBe('PLAYING');

    const simOn = makeCoiledSim(true);
    // Directly place a segment inside path history right at (1.5, 0) so sampleWormSegments retains it
    const p = simOn.state.player;
    p.pathHistory = [];
    for (let i = 0; i < 80; i++) {
      // Loop tightly around so index >= 10 passes right across (1.0, 0)
      const dist = i * 0.6;
      const sx = i < 45 ? 1.0 : 1.0 - (i - 45) * 0.03;
      const sz = i < 45 ? -10 + i * 0.45 : 0;
      p.pathHistory.push({ x: sx, z: sz, y: 0, dist });
    }
    p.x = 0.2;
    p.z = 0;
    p.angle = 0;
    p.totalDist = 79 * 0.6;
    sampleWormSegments(p);

    simOn.step(FIXED_DT, NEUTRAL_INPUT);
    expect(simOn.state.status).toBe('GAME_OVER');
    expect(simOn.state.deathReason).toContain('coils');
  });

  it('ends the run when the player strikes the Shield Wall boundary', () => {
    const sim = new GameSimulation({ initialMode: '3d', selfCollision: false }, makeRng(101));
    sim.start();
    clearRivals(sim);

    sim.state.player.x = 0;
    sim.state.player.z = -(ARENA_RADIUS - 3);
    sim.state.player.angle = -Math.PI / 2;

    for (let i = 0; i < 20; i++) {
      sim.step(FIXED_DT, NEUTRAL_INPUT);
      if (sim.state.status === 'GAME_OVER') break;
    }

    expect(sim.state.status).toBe('GAME_OVER');
    expect(sim.state.deathReason).toContain('Shield Wall');
  });

  it('keeps submerged stalker motion independent when player turns sharply away', () => {
    const sim = new GameSimulation({ initialMode: '3d', selfCollision: false }, makeRng(2026));
    sim.start();
    clearRivals(sim);
    sim.state.spiceOrbs.length = 0;

    // Spawn a submerged stalker ahead-right of player heading East
    const stalker = sim.spawnRival('stalker', {
      x: 18,
      z: -24,
      angle: 0,
      startSubmerged: true,
      length: 20,
    });
    stalker.burrowTimer = 10;

    // Let stalker commit its initial waypoint
    sim.step(FIXED_DT, NEUTRAL_INPUT);
    const committedX = stalker.aiWaypointX;
    const committedZ = stalker.aiWaypointZ;
    expect(committedX).not.toBeNull();
    expect(committedZ).not.toBeNull();

    const startDist = Math.hypot(stalker.x - sim.state.player.x, stalker.z - sim.state.player.z);

    // Player whips around 180 degrees and flees South (+Z) while boosting
    for (let i = 0; i < 90; i++) {
      sim.step(FIXED_DT, {
        steerWorldDir: { dx: 0, dz: 1 },
        turnAxis: 0,
        boost: true,
      });
      if (stalker.burrowState === 'SUBMERGED') {
        // Committed waypoint must NOT snap/chase after the player's turn!
        expect(stalker.aiWaypointX).toBe(committedX);
        expect(stalker.aiWaypointZ).toBe(committedZ);
      }
    }

    const endDist = Math.hypot(stalker.x - sim.state.player.x, stalker.z - sim.state.player.z);
    expect(endDist).toBeGreaterThan(startDist + 20);
  });

  it('applies smooth acceleration and turning inertia on boost and steer', () => {
    const sim = new GameSimulation({ initialMode: '3d', selfCollision: false }, makeRng(13));
    sim.start();
    clearRivals(sim);

    const p = sim.state.player;
    expect(p.speed).toBe(PLAYER_BASE_SPEED);
    expect(p.angularVel).toBe(0);

    // First frame of boosting + turning should ramp smoothly, NOT snap instantly
    sim.step(FIXED_DT, { steerWorldDir: null, turnAxis: 1, boost: true });
    expect(p.speed).toBeGreaterThan(PLAYER_BASE_SPEED);
    expect(p.speed).toBeLessThan(PLAYER_BOOST_SPEED);
    expect(p.angularVel).toBeGreaterThan(0);
    expect(p.angularVel).toBeLessThan(p.turnRate);

    // After sustained boost, speed smoothly reaches PLAYER_BOOST_SPEED
    for (let i = 0; i < 40; i++) {
      sim.step(FIXED_DT, { steerWorldDir: null, turnAxis: 1, boost: true });
    }
    expect(p.speed).toBeCloseTo(PLAYER_BOOST_SPEED, 1);
    expect(p.angularVel).toBeCloseTo(p.turnRate, 1);
  });

  it('maintains uniform high-resolution pathHistory spacing during high-speed turns', () => {
    const sim = new GameSimulation({ initialMode: '3d', selfCollision: false }, makeRng(29));
    sim.start();
    clearRivals(sim);

    for (let i = 0; i < 180; i++) {
      sim.step(FIXED_DT, {
        steerWorldDir: null,
        turnAxis: Math.sin(i * 0.12) > 0 ? 1 : -1,
        boost: true,
      });
    }

    const hist = sim.state.player.pathHistory;
    expect(hist.length).toBeGreaterThan(20);
    for (let i = 1; i < hist.length; i++) {
      const segStep = hist[i].dist - hist[i - 1].dist;
      expect(segStep).toBeGreaterThan(0);
      expect(segStep).toBeLessThanOrEqual(PATH_SAMPLE_STEP * 1.9);
    }
  });

  it('bounds camera zoom to gameplay-safe limits and tracks signed turn angularVel', () => {
    expect(CAMERA_ZOOM_MIN).toBeLessThan(CAMERA_ZOOM_DEFAULT);
    expect(CAMERA_ZOOM_DEFAULT).toBeLessThan(CAMERA_ZOOM_MAX);
    expect(CAMERA_ZOOM_MAX).toBeLessThanOrEqual(1.75);

    const sim = new GameSimulation({ initialMode: '3d', selfCollision: false }, makeRng(41));
    // TITLE attract loop should produce non-zero angularVel during curves
    for (let i = 0; i < 30; i++) {
      sim.step(FIXED_DT, NEUTRAL_INPUT);
    }
    expect(Math.abs(sim.state.player.angularVel)).toBeGreaterThan(0);

    sim.start();
    clearRivals(sim);
    sim.step(FIXED_DT, { steerWorldDir: null, turnAxis: -1, boost: false });
    expect(sim.state.player.angularVel).toBeLessThan(0);

    for (let i = 0; i < 20; i++) {
      sim.step(FIXED_DT, { steerWorldDir: null, turnAxis: 1, boost: false });
    }
    expect(sim.state.player.angularVel).toBeGreaterThan(0);
  });
});
