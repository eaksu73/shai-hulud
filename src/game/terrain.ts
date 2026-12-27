import { ARENA_RADIUS } from './config.ts';

/**
 * Deterministic dune heightfield shared by simulation, 2D contour shading, and 3D terrain mesh.
 * Smoothly flattens toward 0 approaching the outer Shield Wall rocky perimeter.
 */
export function getDuneHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const edgeStart = ARENA_RADIUS - 18;
  const edgeEnd = ARENA_RADIUS + 4;
  let edgeFade = 1;
  if (r > edgeStart) {
    const t = Math.min(1, (r - edgeStart) / (edgeEnd - edgeStart));
    // smoothstep fade to zero
    edgeFade = 1 - t * t * (3 - 2 * t);
  }

  // Primary sweeping erg ridges
  const ridge1 = Math.sin(x * 0.028 + z * 0.017) * 1.45;
  // Cross-wind secondary wave
  const ridge2 = Math.cos(z * 0.041 - x * 0.022 + 0.8) * 0.85;
  // Soft ripple modulation
  const ridge3 = Math.sin((x + z) * 0.072) * 0.35;
  // Broad basin swell
  const swell = Math.cos(x * 0.013 - z * 0.011) * 0.65;

  return (ridge1 + ridge2 + ridge3 + swell) * edgeFade;
}

/**
 * Finite-difference surface normal for the dune heightfield.
 */
export function getDuneNormal(x: number, z: number): { x: number; y: number; z: number } {
  const eps = 1.0;
  const hL = getDuneHeight(x - eps, z);
  const hR = getDuneHeight(x + eps, z);
  const hD = getDuneHeight(x, z - eps);
  const hU = getDuneHeight(x, z + eps);

  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}
