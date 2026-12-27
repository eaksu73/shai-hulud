import type { WormArchetype, WormPalette } from './types.ts';

export const ARENA_RADIUS = 180;
export const FIXED_DT = 1 / 60;

export const CAMERA_ZOOM_MIN = 0.8;
export const CAMERA_ZOOM_DEFAULT = 1.0;
export const CAMERA_ZOOM_MAX = 1.65;
export const CAMERA_ZOOM_STEP = 0.12;

/** Segments with y strictly below this threshold are underground and safely passable. */
export const SURFACE_COLLISION_Y = -0.35;
/** Head elevation held during TELEGRAPH (strictly below SURFACE_COLLISION_Y for fairness). */
export const TELEGRAPH_HEAD_Y = -0.45;
export const SUBMERGED_HEAD_Y = -1.0;
export const EMERGE_PEAK_Y = 0.28;

export const TELEGRAPH_DURATION = 1.1;
export const EMERGE_DURATION = 0.85;
export const DIVE_RATE = 1.55; // normalized y units per second

export const PATH_SAMPLE_STEP = 0.4;
export const SEGMENT_SPACING_RATIO = 0.78;

export const PLAYER_BASE_SPEED = 24;
export const PLAYER_BOOST_SPEED = 39;
export const PLAYER_ACCEL_RATE = 55;
export const PLAYER_DECEL_RATE = 42;
export const PLAYER_TURN_RATE = 3.7;
export const PLAYER_ANGULAR_ACCEL = 22;
export const PLAYER_START_LENGTH = 26;
export const PLAYER_MAX_LENGTH = 135;
export const PLAYER_RADIUS = 2.05;

export const BOOST_DRAIN_PER_SEC = 28;
export const BOOST_PASSIVE_REGEN = 6.5;
export const BOOST_MIN_START = 4;

export const AMBIENT_SPICE_COUNT = 130;
export const SPICE_BLOW_INTERVAL = 24;
export const SPICE_BLOW_ORB_COUNT = 14;
export const COMBO_DURATION = 5.0;

export const SUB_SAND_CROSSING_BONUS = 25;
export const SUB_SAND_CROSSING_COOLDOWN = 0.9;
export const TAKEDOWN_BASE_BONUS = 250;
export const COLOSSUS_TAKEDOWN_BONUS = 500;

export const MIN_RIVALS = 6;
export const MAX_RIVALS = 8;
export const COLOSSUS_SCORE_THRESHOLD = 450;

export const WORM_PALETTES: Record<WormArchetype, WormPalette> = {
  player: {
    bodyPrimary: '#7d6b58',
    bodySecondary: '#473c32',
    ridge: '#b5a289',
    mawInner: '#090403',
    teeth: '#ebe0cc',
    glow: '#38bdf8',
  },
  forager: {
    bodyPrimary: '#785741',
    bodySecondary: '#422d20',
    ridge: '#ab876b',
    mawInner: '#0a0403',
    teeth: '#e2d2b5',
    glow: '#f59e0b',
  },
  stalker: {
    bodyPrimary: '#3e3936',
    bodySecondary: '#1f1c1a',
    ridge: '#6e645c',
    mawInner: '#070302',
    teeth: '#dcd0bc',
    glow: '#ef4444',
  },
  colossus: {
    bodyPrimary: '#8c8070',
    bodySecondary: '#4d453b',
    ridge: '#c4b8a5',
    mawInner: '#0a0504',
    teeth: '#f2e8d5',
    glow: '#fbbf24',
  },
};

export const RIVAL_NAMES: Record<Exclude<WormArchetype, 'player'>, string[]> = {
  forager: ['Dune-Grazer', 'Cinnamon-Drifter', 'Ochre-Crawler', 'Sift-Hunter'],
  stalker: ['Deep-Fang', 'Shadow-Maker', 'Ash-Lurker', 'Red-Tremor'],
  colossus: ['Old-Father', 'Great-Maker', 'Grandfather-of-Sand'],
};
