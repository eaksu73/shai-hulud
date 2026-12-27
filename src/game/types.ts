export type RenderMode = '2d' | '3d';

export type GameStatus = 'TITLE' | 'PLAYING' | 'PAUSED' | 'GAME_OVER';

export type BurrowState = 'SURFACE' | 'DIVING' | 'SUBMERGED' | 'TELEGRAPH' | 'EMERGING';

export type WormArchetype = 'player' | 'forager' | 'stalker' | 'colossus';

export interface PathSample {
  x: number;
  z: number;
  /** 0 = surface, -1.0 = fully submerged, +0.28 = breach crest arch */
  y: number;
  /** Cumulative arc-length traveled by worm head */
  dist: number;
}

export interface WormSegment {
  x: number;
  z: number;
  /** Normalized elevation matching PathSample.y */
  y: number;
  /** Heading tangent in radians (atan2(dz, dx)) */
  angle: number;
  radius: number;
  index: number;
}

export interface WormPalette {
  bodyPrimary: string;
  bodySecondary: string;
  ridge: string;
  mawInner: string;
  teeth: string;
  glow: string;
}

export interface Worm {
  id: number;
  name: string;
  isPlayer: boolean;
  archetype: WormArchetype;
  colors: WormPalette;
  burrowState: BurrowState;
  burrowTimer: number;
  /** 0..1 progress through telegraph warning phase */
  telegraphProgress: number;
  /** 0..1 progress through emerging arch phase */
  emergeProgress: number;
  /** Normalized head elevation (always 0 for player) */
  headY: number;
  x: number;
  z: number;
  angle: number;
  speed: number;
  baseSpeed: number;
  turnRate: number;
  angularVel: number;
  radius: number;
  targetLength: number;
  totalDist: number;
  boosting: boolean;
  boostEnergy: number;
  alive: boolean;
  pathHistory: PathSample[];
  segments: WormSegment[];
  aiTargetAngle: number;
  aiDecisionTimer: number;
  aiWaypointX: number | null;
  aiWaypointZ: number | null;
  lastSubSandCrossTime: number;
  telegraphOriginX: number;
  telegraphOriginZ: number;
}

export type SpiceKind = 'ambient' | 'blow' | 'remains';

export interface SpiceOrb {
  id: number;
  x: number;
  z: number;
  value: number;
  radius: number;
  kind: SpiceKind;
  pulsePhase: number;
  ttl?: number;
}

export interface GameSettings {
  initialMode: RenderMode;
  selfCollision: boolean;
  muted: boolean;
}

export interface InputState {
  steerWorldDir: { dx: number; dz: number } | null;
  turnAxis: number;
  boost: boolean;
}

export interface ActiveAlert {
  text: string;
  tone: 'amber' | 'cyan' | 'danger';
  timeLeft: number;
}

export type GameEvent =
  | { type: 'SPICE_COLLECT'; x: number; z: number; value: number; kind: SpiceKind; combo: number }
  | { type: 'WORM_DIVE'; wormId: number; x: number; z: number; archetype: WormArchetype }
  | { type: 'WORM_TELEGRAPH'; wormId: number; x: number; z: number; radius: number; archetype: WormArchetype }
  | { type: 'WORM_BREACH'; wormId: number; x: number; z: number; radius: number; archetype: WormArchetype }
  | { type: 'SUB_SAND_CROSSING'; wormId: number; x: number; z: number; bonus: number }
  | { type: 'RIVAL_TAKEDOWN'; wormId: number; x: number; z: number; bonus: number; archetype: WormArchetype; name: string }
  | { type: 'PLAYER_DEATH'; x: number; z: number; reason: string }
  | { type: 'SPICE_BLOW'; x: number; z: number; count: number };

export interface GameState {
  status: GameStatus;
  time: number;
  score: number;
  bestScore: number;
  combo: number;
  comboTimer: number;
  takedowns: number;
  subSandCrossings: number;
  peakLength: number;
  deathReason: string;
  arenaRadius: number;
  player: Worm;
  rivals: Worm[];
  spiceOrbs: SpiceOrb[];
  activeAlert: ActiveAlert | null;
  settings: GameSettings;
}
