/**
 * Pure (three.js-free) helpers for the dynamic sandworm bore-tube mesh.
 * Writes ring positions AND analytic outward normals directly, so the renderer never needs
 * BufferGeometry.computeVertexNormals() (which ignores drawRange and rescans the whole buffer).
 */

export interface TubeSegmentLike {
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface TubeRingTables {
  radialSegs: number;
  ringVerts: number;
  cos: Float32Array;
  sin: Float32Array;
}

export interface TubeBuildResult {
  ringCount: number;
  centerX: number;
  centerY: number;
  centerZ: number;
  radius: number;
}

export const TUBE_V_STEP = 0.12;

export function createRingTables(radialSegs: number): TubeRingTables {
  const ringVerts = radialSegs + 1;
  const cos = new Float32Array(ringVerts);
  const sin = new Float32Array(ringVerts);
  for (let s = 0; s <= radialSegs; s++) {
    const theta = (s / radialSegs) * Math.PI * 2;
    cos[s] = Math.cos(theta);
    sin[s] = Math.sin(theta);
  }
  return { radialSegs, ringVerts, cos, sin };
}

/** Outward-facing triangle winding (a, b, c) and (b, d, c), shared by every tube mesh. */
export function buildTubeIndices(maxRings: number, radialSegs: number): Uint32Array {
  const ringVerts = radialSegs + 1;
  const indices = new Uint32Array((maxRings - 1) * radialSegs * 6);
  let ptr = 0;
  for (let r = 0; r < maxRings - 1; r++) {
    for (let s = 0; s < radialSegs; s++) {
      const a = r * ringVerts + s;
      const b = a + 1;
      const c = (r + 1) * ringVerts + s;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = d;
      indices[ptr++] = c;
    }
  }
  return indices;
}

/** Static UVs (written once): u wraps twice around the girth, v advances per ring. */
export function buildTubeUVs(maxRings: number, radialSegs: number, vStep = TUBE_V_STEP): Float32Array {
  const ringVerts = radialSegs + 1;
  const uvs = new Float32Array(maxRings * ringVerts * 2);
  for (let r = 0; r < maxRings; r++) {
    for (let s = 0; s <= radialSegs; s++) {
      const i = (r * ringVerts + s) * 2;
      uvs[i] = (s / radialSegs) * 2.0;
      uvs[i + 1] = r * vStep;
    }
  }
  return uvs;
}

/** Highest segment elevation (normalized sim units) — used to skip fully buried worms. */
export function maxSegmentY(segs: readonly TubeSegmentLike[]): number {
  let m = -Infinity;
  for (let i = 0; i < segs.length; i++) if (segs[i].y > m) m = segs[i].y;
  return m;
}

/**
 * Writes tube rings (segment ring + smoothing midpoint ring + closed tail tip) into `positions`
 * and `normals`. Returns the ring count and a bounding sphere for frustum culling.
 */
export function writeTubeRings(
  segs: readonly TubeSegmentLike[],
  maxRings: number,
  tables: TubeRingTables,
  positions: Float32Array,
  normals: Float32Array,
  heightAt: (x: number, z: number) => number,
  depthScale: number,
  girth: number,
  centerYs: Float32Array,
  out: TubeBuildResult,
): TubeBuildResult {
  const segCount = Math.min(segs.length, Math.floor(maxRings / 2) - 1, centerYs.length);
  out.ringCount = 0;
  if (segCount < 2) return out;

  const { radialSegs, ringVerts, cos, sin } = tables;
  let ring = 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let maxR = 0;

  for (let i = 0; i < segCount; i++) {
    const s = segs[i];
    const cy = heightAt(s.x, s.z) + s.y * depthScale + s.radius * 0.24;
    centerYs[i] = cy;
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;
    if (s.z < minZ) minZ = s.z;
    if (s.z > maxZ) maxZ = s.z;
    if (s.radius > maxR) maxR = s.radius;
  }

  const writeRing = (
    cx: number,
    cy: number,
    cz: number,
    tx: number,
    ty: number,
    tz: number,
    radius: number,
  ): void => {
    let len = Math.hypot(tx, ty, tz);
    if (len > 1e-5) {
      tx /= len;
      ty /= len;
      tz /= len;
    } else {
      tx = 1;
      ty = 0;
      tz = 0;
    }

    // right = dir × ref  (ref = world up, or +Z when the tangent is near-vertical)
    let rx: number;
    let ry: number;
    let rz: number;
    if (Math.abs(ty) > 0.92) {
      rx = ty;
      ry = -tx;
      rz = 0;
    } else {
      rx = -tz;
      ry = 0;
      rz = tx;
    }
    len = Math.hypot(rx, ry, rz) || 1;
    rx /= len;
    ry /= len;
    rz /= len;

    // up = right × dir
    let ux = ry * tz - rz * ty;
    let uy = rz * tx - rx * tz;
    let uz = rx * ty - ry * tx;
    len = Math.hypot(ux, uy, uz) || 1;
    ux /= len;
    uy /= len;
    uz /= len;

    const base = ring * ringVerts * 3;
    for (let s = 0; s <= radialSegs; s++) {
      const c = cos[s];
      const sn = sin[s];
      const nx = rx * c + ux * sn;
      const ny = ry * c + uy * sn;
      const nz = rz * c + uz * sn;
      const vi = base + s * 3;
      positions[vi] = cx + nx * radius;
      positions[vi + 1] = cy + ny * radius;
      positions[vi + 2] = cz + nz * radius;
      normals[vi] = nx;
      normals[vi + 1] = ny;
      normals[vi + 2] = nz;
    }
    ring++;
  };

  for (let i = 0; i < segCount; i++) {
    const seg = segs[i];
    const pi = i > 0 ? i - 1 : 0;
    const ni = i < segCount - 1 ? i + 1 : segCount - 1;
    const prev = segs[pi];
    const next = segs[ni];
    const wy = centerYs[i];

    writeRing(seg.x, wy, seg.z, prev.x - next.x, centerYs[pi] - centerYs[ni], prev.z - next.z, seg.radius * girth);

    if (i < segCount - 1 && ring < maxRings - 1) {
      const ny = centerYs[i + 1];
      writeRing(
        (seg.x + next.x) * 0.5,
        (wy + ny) * 0.5,
        (seg.z + next.z) * 0.5,
        seg.x - next.x,
        wy - ny,
        seg.z - next.z,
        ((seg.radius + next.radius) * 0.5) * girth,
      );
    }
  }

  // Closed tapered tail tip
  const tail = segs[segCount - 1];
  const tailPrev = segs[segCount - 2];
  const ttx = tailPrev.x - tail.x;
  const ttz = tailPrev.z - tail.z;
  const tLen = Math.hypot(ttx, ttz) || 1;
  if (ring < maxRings) {
    writeRing(
      tail.x - (ttx / tLen) * tail.radius * 1.15,
      centerYs[segCount - 1] - tail.radius * 0.16,
      tail.z - (ttz / tLen) * tail.radius * 1.15,
      ttx,
      0,
      ttz,
      0.03,
    );
  }

  out.ringCount = ring;
  out.centerX = (minX + maxX) * 0.5;
  out.centerY = (minY + maxY) * 0.5;
  out.centerZ = (minZ + maxZ) * 0.5;
  out.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5 + maxR * girth + 1.5;
  return out;
}
