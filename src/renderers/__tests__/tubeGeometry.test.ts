import { describe, expect, it } from 'vitest';
import {
  buildTubeIndices,
  buildTubeUVs,
  createRingTables,
  maxSegmentY,
  writeTubeRings,
  type TubeBuildResult,
  type TubeSegmentLike,
} from '../tubeGeometry.ts';

const MAX_RINGS = 360;

function straightWorm(count: number, y = 0): TubeSegmentLike[] {
  return Array.from({ length: count }, (_, i) => ({ x: -i * 1.6, y, z: 0, radius: 2 }));
}

function curvedWorm(count: number): TubeSegmentLike[] {
  return Array.from({ length: count }, (_, i) => {
    const a = i * 0.12;
    return { x: Math.cos(a) * 30, y: Math.sin(i * 0.3) * 0.2, z: Math.sin(a) * 30, radius: 1.5 + (i % 3) * 0.1 };
  });
}

function build(segs: TubeSegmentLike[], radialSegs = 14, heightAt = (_x: number, _z: number) => 0) {
  const tables = createRingTables(radialSegs);
  const positions = new Float32Array(MAX_RINGS * tables.ringVerts * 3);
  const normals = new Float32Array(MAX_RINGS * tables.ringVerts * 3);
  const centerYs = new Float32Array(MAX_RINGS);
  const out: TubeBuildResult = { ringCount: 0, centerX: 0, centerY: 0, centerZ: 0, radius: 0 };
  writeTubeRings(segs, MAX_RINGS, tables, positions, normals, heightAt, 5.8, 1.16, centerYs, out);
  return { tables, positions, normals, centerYs, out };
}

describe('tube geometry (analytic normals, no computeVertexNormals)', () => {
  it('ring tables close the seam exactly', () => {
    const t = createRingTables(14);
    expect(t.ringVerts).toBe(15);
    expect(t.cos[0]).toBeCloseTo(1, 6);
    expect(t.cos[14]).toBeCloseTo(1, 6);
    expect(t.sin[14]).toBeCloseTo(0, 6);
  });

  it('builds correctly sized shared index and static UV buffers', () => {
    const idx = buildTubeIndices(MAX_RINGS, 14);
    expect(idx.length).toBe((MAX_RINGS - 1) * 14 * 6);
    expect(Math.max(...idx)).toBe(MAX_RINGS * 15 - 1);
    const uvs = buildTubeUVs(MAX_RINGS, 14);
    expect(uvs.length).toBe(MAX_RINGS * 15 * 2);
    expect(uvs[(10 * 15 + 14) * 2]).toBeCloseTo(2.0, 6);
    expect(uvs[(10 * 15) * 2 + 1]).toBeCloseTo(1.2, 6);
  });

  it('writes segment + midpoint rings + tail tip (2n rings) for n segments', () => {
    const { out } = build(straightWorm(30));
    expect(out.ringCount).toBe(60);
  });

  it('caps ring count to the preallocated buffer for very long worms', () => {
    const { out } = build(straightWorm(400));
    expect(out.ringCount).toBeLessThanOrEqual(MAX_RINGS);
    expect(out.ringCount).toBeGreaterThan(300);
  });

  it('emits unit-length outward normals that match the radial offset of each vertex', () => {
    const segs = curvedWorm(40);
    const { tables, positions, normals, out } = build(segs, 22, (x, z) => Math.sin(x * 0.05) + Math.cos(z * 0.04));
    const rv = tables.ringVerts;
    // Check every segment ring (even indices) except the tail tip
    for (let r = 0; r < out.ringCount - 1; r += 2) {
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let s = 0; s < tables.radialSegs; s++) {
        const vi = (r * rv + s) * 3;
        cx += positions[vi];
        cy += positions[vi + 1];
        cz += positions[vi + 2];
      }
      cx /= tables.radialSegs;
      cy /= tables.radialSegs;
      cz /= tables.radialSegs;
      for (let s = 0; s <= tables.radialSegs; s++) {
        const vi = (r * rv + s) * 3;
        const nx = normals[vi];
        const ny = normals[vi + 1];
        const nz = normals[vi + 2];
        expect(Number.isFinite(nx + ny + nz)).toBe(true);
        expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 4);
        const ox = positions[vi] - cx;
        const oy = positions[vi + 1] - cy;
        const oz = positions[vi + 2] - cz;
        const ol = Math.hypot(ox, oy, oz);
        expect((ox * nx + oy * ny + oz * nz) / ol).toBeGreaterThan(0.999);
      }
    }
  });

  it('stays finite for near-vertical tangents (diving worm fallback axis)', () => {
    const segs: TubeSegmentLike[] = Array.from({ length: 8 }, (_, i) => ({ x: 0, y: -i * 0.5, z: i * 0.01, radius: 1.8 }));
    const { positions, normals, out, tables } = build(segs);
    const n = out.ringCount * tables.ringVerts * 3;
    for (let i = 0; i < n; i++) {
      expect(Number.isFinite(positions[i])).toBe(true);
      expect(Number.isFinite(normals[i])).toBe(true);
    }
  });

  it('bounding sphere encloses every written vertex (safe frustum culling)', () => {
    const { tables, positions, out } = build(curvedWorm(60), 14, (x) => Math.sin(x * 0.1) * 2);
    const n = out.ringCount * tables.ringVerts;
    for (let v = 0; v < n; v++) {
      const d = Math.hypot(
        positions[v * 3] - out.centerX,
        positions[v * 3 + 1] - out.centerY,
        positions[v * 3 + 2] - out.centerZ,
      );
      expect(d).toBeLessThanOrEqual(out.radius);
    }
  });

  it('returns zero rings for degenerate worms and reports max elevation', () => {
    expect(build(straightWorm(1)).out.ringCount).toBe(0);
    expect(maxSegmentY(straightWorm(5, -0.9))).toBeCloseTo(-0.9, 6);
    expect(maxSegmentY([{ x: 0, y: -1, z: 0, radius: 1 }, { x: 0, y: 0.2, z: 0, radius: 1 }])).toBeCloseTo(0.2, 6);
  });
});
