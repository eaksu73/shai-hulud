import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ARENA_RADIUS, SURFACE_COLLISION_Y } from '../game/config.ts';
import {
  compute3DPortraitZoomScale,
  compute3DTargetFov,
  getRender3DProfile,
  isLowPowerDevice,
  readDeviceTraits,
  type Render3DProfile,
} from '../game/mobile.ts';
import { getDuneHeight } from '../game/terrain.ts';
import type { GameEvent, GameState, Worm } from '../game/types.ts';
import type { IGameRenderer } from './renderer.ts';
import {
  buildTubeIndices,
  buildTubeUVs,
  createRingTables,
  maxSegmentY,
  writeTubeRings,
  type TubeBuildResult,
  type TubeRingTables,
} from './tubeGeometry.ts';

const MAX_WORM_MESHES = 12;
const MAX_TUBE_RINGS = 360;
const TUBE_GIRTH = 1.16;
/** Rivals whose every segment sits below this are fully hidden under the dunes — skip their tube. */
const BURIED_TUBE_Y = -0.7;

const MAX_SUBMERGED_MOUNDS = 460;
const MAX_FURROW_STAMPS = 360;
const FURROW_LIFETIME = 4.5;
const MAX_SPICE_INSTANCES = 320;
const MAX_TELEGRAPH_RINGS = 10;
const DEPTH_SCALE = 5.8;

const AMBIENT_BOX_XZ = 170;

type SurfaceMaterial = THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;

interface SurfaceMatParams {
  color?: THREE.ColorRepresentation;
  map?: THREE.Texture;
  bumpMap?: THREE.Texture;
  bumpScale?: number;
  roughnessMap?: THREE.Texture;
  roughness?: number;
  metalness?: number;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  flatShading?: boolean;
  alphaTest?: number;
  side?: THREE.Side;
}

export interface Render3DStats {
  calls: number;
  triangles: number;
  pixelRatio: number;
  lowPower: boolean;
}
const AMBIENT_BOX_Y = 26;

interface Particle3D {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  color: THREE.Color;
}

interface FurrowPoint {
  x: number;
  y: number;
  z: number;
  angle: number;
  width: number;
  age: number;
  active: boolean;
}

interface WormTubeVisual {
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  mat: SurfaceMaterial;
  positions: Float32Array;
  normals: Float32Array;
  posAttr: THREE.BufferAttribute;
  normAttr: THREE.BufferAttribute;
  bounds: THREE.Sphere;
}

interface HeadAssembly {
  group: THREE.Group;
  outerMat: SurfaceMaterial;
  teethMat: SurfaceMaterial;
  outerTeethGroup: THREE.Object3D;
  innerTeethGroup: THREE.Object3D;
}

interface TelegraphVisual {
  group: THREE.Group;
  ring1: THREE.Mesh;
  ring2: THREE.Mesh;
  mound: THREE.Mesh;
  mat1: THREE.MeshBasicMaterial;
  mat2: THREE.MeshBasicMaterial;
}

export class Renderer3D implements IGameRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight!: THREE.DirectionalLight;
  private active = false;
  private width = 1280;
  private height = 720;
  private profile: Render3DProfile;
  private ringTables: TubeRingTables;
  private tubeCenterYs = new Float32Array(MAX_TUBE_RINGS);
  private tubeResult: TubeBuildResult = { ringCount: 0, centerX: 0, centerY: 0, centerZ: 0, radius: 1 };
  private grainCursor = 0;
  private plumeCursor = 0;

  private sandColorMap!: THREE.CanvasTexture;
  private sandBumpMap!: THREE.CanvasTexture;
  private wormSkinColorMap!: THREE.CanvasTexture;
  private wormSkinBumpMap!: THREE.CanvasTexture;
  private wormSkinRoughnessMap!: THREE.CanvasTexture;
  private baleenIrisMap!: THREE.CanvasTexture;
  private jubbaFabricMap!: THREE.CanvasTexture;
  private dustPlumeMap!: THREE.CanvasTexture;
  private roundGrainMap!: THREE.CanvasTexture;

  private wormTubes: WormTubeVisual[] = [];
  private headPool: HeadAssembly[] = [];
  private telegraphPool: TelegraphVisual[] = [];

  private moundInstanced!: THREE.InstancedMesh;
  private furrowInstanced!: THREE.InstancedMesh;
  private furrows: FurrowPoint[] = [];
  private furrowWriteIdx = 0;
  private furrowAccum = 0;

  private spiceInstanced!: THREE.InstancedMesh;

  private grainPoints!: THREE.Points;
  private grainPositions!: Float32Array;
  private grainColors!: Float32Array;
  private grains: Particle3D[] = [];

  private plumePoints!: THREE.Points;
  private plumePositions!: Float32Array;
  private plumeColors!: Float32Array;
  private plumes: Particle3D[] = [];

  private riderGroup!: THREE.Group;
  private riderBodyGroup!: THREE.Group;
  private armLeft!: THREE.Mesh;
  private armRight!: THREE.Mesh;
  private handLeftAnchor!: THREE.Object3D;
  private handRightAnchor!: THREE.Object3D;
  private riderLean = 0;
  private cloakMesh!: THREE.Mesh;
  private cloakBasePos!: Float32Array;
  private ropeLeft!: THREE.Mesh;
  private ropeRight!: THREE.Mesh;
  private hookLeft!: THREE.Mesh;
  private hookRight!: THREE.Mesh;
  private priedSeamMesh!: THREE.Mesh;

  private ambientDust!: THREE.Points;
  private dustPositions!: Float32Array;

  private camPos = new THREE.Vector3(0, 44, 36);
  private camLook = new THREE.Vector3(0, 0, -4);
  private camInitialized = false;
  private targetZoom = 1.0;
  private currentZoom = 1.0;
  private shake = 0;
  private wakeAccum = 0;

  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private rayHit = new THREE.Vector3();

  private dummyObj = new THREE.Object3D();
  private tempColor = new THREE.Color();
  private tempVecB = new THREE.Vector3();
  private tempHandL = new THREE.Vector3();
  private tempHandR = new THREE.Vector3();
  private tempDir = new THREE.Vector3();
  private tempUp = new THREE.Vector3(0, 1, 0);
  private tempPitchQuat = new THREE.Quaternion();
  private tempAlignQuat = new THREE.Quaternion();
  private tempXAxis = new THREE.Vector3(1, 0, 0);

  constructor() {
    // Low-power profile for phones and all iOS/iPadOS WebKit devices (desktop visuals unchanged).
    // Override with ?quality=low or ?quality=high.
    const qualityParam = new URLSearchParams(window.location.search).get('quality');
    const lowPower =
      qualityParam === 'low' ? true : qualityParam === 'high' ? false : isLowPowerDevice(readDeviceTraits());
    this.profile = getRender3DProfile(lowPower);
    this.ringTables = createRingTables(this.profile.radialSegments);

    this.renderer = new THREE.WebGLRenderer({
      antialias: this.profile.antialias,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(this.profile.maxPixelRatio, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = this.profile.softShadows ? THREE.PCFSoftShadowMap : THREE.BasicShadowMap;
    this.renderer.domElement.className = 'game-canvas canvas-3d';

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xc88f54);
    this.scene.fog = new THREE.FogExp2(0xc48b50, 0.0042);

    this.camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.5, 650);

    this.createRoundGrainTexture();
    this.createDustPlumeTexture();
    this.createSandTextures();
    this.createWormSkinTextures();
    this.createBaleenIrisTexture();
    this.createJubbaFabricTexture();
    this.buildLightingAndSky();
    this.buildDesertTerrain();
    this.buildShieldWall();
    this.buildWormPools();
    this.buildFurrowPool();
    this.buildFremenRider();
    this.buildSpicePool();
    this.buildParticleSystems();
    this.buildAmbientDust();
  }

  /** PBR on desktop; cheap per-fragment Lambert (no GGX/roughness map) on low-power devices. */
  private makeSurfaceMat(p: SurfaceMatParams): SurfaceMaterial {
    const params: Record<string, unknown> = {};
    const assign = (key: string, value: unknown): void => {
      if (value !== undefined) params[key] = value;
    };
    assign('color', p.color);
    assign('map', p.map);
    assign('bumpMap', p.bumpMap);
    assign('bumpScale', p.bumpScale);
    assign('emissive', p.emissive);
    assign('emissiveIntensity', p.emissiveIntensity);
    assign('flatShading', p.flatShading);
    assign('alphaTest', p.alphaTest);
    assign('side', p.side);
    if (!this.profile.pbrMaterials) {
      return new THREE.MeshLambertMaterial(params as THREE.MeshLambertMaterialParameters);
    }
    assign('roughnessMap', p.roughnessMap);
    assign('roughness', p.roughness);
    assign('metalness', p.metalness);
    return new THREE.MeshStandardMaterial(params as THREE.MeshStandardMaterialParameters);
  }

  /** Bakes a ring of identical cone teeth into ONE geometry (1 draw call instead of dozens). */
  private bakeRadialTeeth(
    base: THREE.BufferGeometry,
    count: number,
    ringRadius: number,
    tilt: number,
    phase: number,
  ): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const o = new THREE.Object3D();
    o.rotation.order = 'YXZ';
    for (let t = 0; t < count; t++) {
      const a = ((t + phase) / count) * Math.PI * 2;
      o.position.set(Math.cos(a) * ringRadius, -0.02, Math.sin(a) * ringRadius);
      o.rotation.set(0, -a, tilt);
      o.updateMatrix();
      parts.push(base.clone().applyMatrix4(o.matrix));
    }
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) throw new Error('Failed to merge worm baleen teeth geometry');
    return merged;
  }

  public getRenderStats(): Render3DStats {
    return {
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      pixelRatio: this.renderer.getPixelRatio(),
      lowPower: this.profile.lowPower,
    };
  }

  private createRoundGrainTexture(): void {
    const size = 32;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
    g.addColorStop(0.0, 'rgba(255, 246, 224, 1.0)');
    g.addColorStop(0.5, 'rgba(242, 206, 148, 0.78)');
    g.addColorStop(1.0, 'rgba(220, 166, 98, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    this.roundGrainMap = new THREE.CanvasTexture(c);
  }

  private createDustPlumeTexture(): void {
    const size = 128;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const lobes = [
      { x: 64, y: 64, r: 58, a: 0.45 },
      { x: 44, y: 54, r: 42, a: 0.3 },
      { x: 84, y: 60, r: 40, a: 0.28 },
      { x: 58, y: 82, r: 38, a: 0.26 },
    ];
    for (const l of lobes) {
      const g = ctx.createRadialGradient(l.x, l.y, 4, l.x, l.y, l.r);
      g.addColorStop(0, `rgba(255, 236, 198, ${l.a})`);
      g.addColorStop(0.55, `rgba(232, 184, 118, ${l.a * 0.42})`);
      g.addColorStop(1, 'rgba(210, 148, 76, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(l.x, l.y, l.r, 0, Math.PI * 2);
      ctx.fill();
    }
    this.dustPlumeMap = new THREE.CanvasTexture(c);
    this.dustPlumeMap.colorSpace = THREE.SRGBColorSpace;
  }

  private createSandTextures(): void {
    // Organic strictly-periodic Wadi Rum sand texture (NO corduroy horizontal stripes!)
    const size = this.profile.textureSize;
    const cCanvas = document.createElement('canvas');
    cCanvas.width = size;
    cCanvas.height = size;
    const cctx = cCanvas.getContext('2d')!;
    const bCanvas = document.createElement('canvas');
    bCanvas.width = size;
    bCanvas.height = size;
    const bctx = bCanvas.getContext('2d')!;

    const cImg = cctx.createImageData(size, size);
    const bImg = bctx.createImageData(size, size);
    const cd = cImg.data;
    const bd = bImg.data;

    for (let y = 0; y < size; y++) {
      const v = (y / size) * Math.PI * 2;
      for (let x = 0; x < size; x++) {
        const u = (x / size) * Math.PI * 2;
        // Multi-frequency periodic wind-ripple interference (natural organic desert!)
        const w1 = Math.sin(u * 2 + v * 7 + Math.sin(u * 3 - v * 2) * 0.7);
        const w2 = Math.sin(u * 4 + v * 15 + Math.cos(u * 2 + v * 3) * 0.9) * 0.45;
        const w3 = Math.cos(u * 6 - v * 11) * 0.18;
        const h = (w1 + w2 + w3) / 1.63; // -1..1

        // Subtle deterministic mineral sand sparkle
        const hash = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        const grain = (hash - Math.floor(hash) - 0.5) * 14;

        const idx = (y * size + x) * 4;
        cd[idx] = Math.max(0, Math.min(255, 206 + h * 15 + grain * 0.7));
        cd[idx + 1] = Math.max(0, Math.min(255, 146 + h * 12 + grain * 0.55));
        cd[idx + 2] = Math.max(0, Math.min(255, 84 + h * 9 + grain * 0.35));
        cd[idx + 3] = 255;

        const bv = Math.max(0, Math.min(255, 128 + h * 42 + grain));
        bd[idx] = bv;
        bd[idx + 1] = bv;
        bd[idx + 2] = bv;
        bd[idx + 3] = 255;
      }
    }

    cctx.putImageData(cImg, 0, 0);
    bctx.putImageData(bImg, 0, 0);

    this.sandColorMap = new THREE.CanvasTexture(cCanvas);
    this.sandColorMap.wrapS = THREE.RepeatWrapping;
    this.sandColorMap.wrapT = THREE.RepeatWrapping;
    this.sandColorMap.repeat.set(9, 9);
    this.sandColorMap.colorSpace = THREE.SRGBColorSpace;

    this.sandBumpMap = new THREE.CanvasTexture(bCanvas);
    this.sandBumpMap.wrapS = THREE.RepeatWrapping;
    this.sandBumpMap.wrapT = THREE.RepeatWrapping;
    this.sandBumpMap.repeat.set(9, 9);
  }

  private createWormSkinTextures(): void {
    // Texture-perceived ancient armored plates: tight sharp seams, heavy rocky scars, calcified scabs & pitting
    const size = this.profile.textureSize;
    const px = size / 512;
    const cCanvas = document.createElement('canvas');
    cCanvas.width = size;
    cCanvas.height = size;
    const cctx = cCanvas.getContext('2d')!;
    const bCanvas = document.createElement('canvas');
    bCanvas.width = size;
    bCanvas.height = size;
    const bctx = bCanvas.getContext('2d')!;
    const rCanvas = document.createElement('canvas');
    rCanvas.width = size;
    rCanvas.height = size;
    const rctx = rCanvas.getContext('2d')!;

    const cImg = cctx.createImageData(size, size);
    const bImg = bctx.createImageData(size, size);
    const rImg = rctx.createImageData(size, size);
    const cd = cImg.data;
    const bd = bImg.data;
    const rd = rImg.data;

    const bandsPerTile = 6;
    for (let y = 0; y < size; y++) {
      const v = (y / size) * Math.PI * 2;
      const bandPos = ((y / size) * bandsPerTile) % 1;
      // Narrow crisp dark tectonic seam (~7% width) separating flat heavy armor plates!
      const isSeam = bandPos < 0.045 || bandPos > 0.965;
      const bevelEdge = !isSeam && bandPos < 0.1 ? (bandPos - 0.045) / 0.055 : 1.0;
      const plateShade = isSeam ? 0.34 : 0.86 + bevelEdge * 0.14;
      const plateHeight = isSeam ? 28 : Math.round(148 + bevelEdge * 52);

      for (let x = 0; x < size; x++) {
        const u = (x / size) * Math.PI * 2;
        // Heavy organic rocky mottling & calcified scab variation
        const m1 = Math.sin(u * 4 + v * 3) * Math.cos(u * 5 - v * 2);
        const m2 = Math.sin(u * 11 - v * 9) * 0.45;
        const m3 = Math.cos(u * 23 + v * 17) * 0.22;
        const hash = Math.sin(x * 17.31 + y * 51.73) * 19453.1;
        const micro = hash - Math.floor(hash) - 0.5;
        const scab = m1 * 0.55 + m2 * 0.35 + m3 * 0.2 + micro * 0.32;

        // Subtle longitudinal interlocking stone-plate breaks
        const plateIdx = Math.floor((y / size) * bandsPerTile);
        const cellU = ((x / size) * 7 + plateIdx * 0.41) % 1;
        const crack = !isSeam && cellU < 0.014 ? 0.68 : 1.0;

        const lum = Math.max(0.24, Math.min(1.15, (plateShade + scab * 0.18) * crack));
        const idx = (y * size + x) * 4;
        cd[idx] = Math.max(0, Math.min(255, 224 * lum));
        cd[idx + 1] = Math.max(0, Math.min(255, 206 * lum));
        cd[idx + 2] = Math.max(0, Math.min(255, 182 * lum));
        cd[idx + 3] = 255;

        const bv = Math.max(0, Math.min(255, plateHeight + scab * 52 - (crack < 1 ? 68 : 0)));
        bd[idx] = bv;
        bd[idx + 1] = bv;
        bd[idx + 2] = bv;
        bd[idx + 3] = 255;

        // Dusty matte seams (248), slightly sand-scoured stony crowns (180)
        const rv = Math.max(0, Math.min(255, (isSeam ? 248 : 192) + micro * 24 - Math.max(0, m1) * 18));
        rd[idx] = rv;
        rd[idx + 1] = rv;
        rd[idx + 2] = rv;
        rd[idx + 3] = 255;
      }
    }

    cctx.putImageData(cImg, 0, 0);
    bctx.putImageData(bImg, 0, 0);
    rctx.putImageData(rImg, 0, 0);

    // Ancient battle scars, sand-blasted abrasion gouges & jagged calcified fractures
    for (let i = 0; i < 95; i++) {
      const sx = ((i * 53.7) % 512) * px;
      const sy = ((i * 109.3) % 512) * px;
      const len = (18 + (i % 6) * 12) * px;
      const sway = Math.sin(i * 2.7) * 11 * px;
      const dark = i % 3 !== 0;
      cctx.strokeStyle = dark ? 'rgba(26, 18, 12, 0.42)' : 'rgba(222, 204, 174, 0.28)';
      bctx.strokeStyle = dark ? 'rgba(18, 18, 18, 0.65)' : 'rgba(245, 245, 245, 0.35)';
      cctx.lineWidth = Math.max(0.75, (i % 5 === 0 ? 2.1 : 1.0) * px);
      bctx.lineWidth = cctx.lineWidth;
      cctx.beginPath();
      cctx.moveTo(sx, sy);
      cctx.quadraticCurveTo(sx + sway, sy + len * 0.5, sx - sway * 0.35, sy + len);
      cctx.stroke();
      bctx.beginPath();
      bctx.moveTo(sx, sy);
      bctx.quadraticCurveTo(sx + sway, sy + len * 0.5, sx - sway * 0.35, sy + len);
      bctx.stroke();
    }

    this.wormSkinColorMap = new THREE.CanvasTexture(cCanvas);
    this.wormSkinColorMap.wrapS = THREE.RepeatWrapping;
    this.wormSkinColorMap.wrapT = THREE.RepeatWrapping;
    this.wormSkinColorMap.colorSpace = THREE.SRGBColorSpace;

    this.wormSkinBumpMap = new THREE.CanvasTexture(bCanvas);
    this.wormSkinBumpMap.wrapS = THREE.RepeatWrapping;
    this.wormSkinBumpMap.wrapT = THREE.RepeatWrapping;

    this.wormSkinRoughnessMap = new THREE.CanvasTexture(rCanvas);
    this.wormSkinRoughnessMap.wrapS = THREE.RepeatWrapping;
    this.wormSkinRoughnessMap.wrapT = THREE.RepeatWrapping;
  }

  private createJubbaFabricTexture(): void {
    // Coarse distressed Bedouin-inspired Fremen Jubba desert linen weave with frayed tattered hem alpha
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = '#a89272';
    ctx.fillRect(0, 0, size, size);

    // Coarse cross-weave warp & weft fibers
    for (let i = 0; i < size; i += 4) {
      ctx.fillStyle = i % 8 === 0 ? 'rgba(66, 52, 36, 0.22)' : 'rgba(222, 202, 168, 0.16)';
      ctx.fillRect(0, i, size, 1.5);
      ctx.fillRect(i, 0, 1.5, size);
    }

    // Sun-bleached crest & sand-dusty darker folds
    const dust = ctx.createLinearGradient(0, 0, 0, size);
    dust.addColorStop(0.0, 'rgba(62, 50, 38, 0.28)');
    dust.addColorStop(0.45, 'rgba(208, 188, 154, 0.18)');
    dust.addColorStop(0.85, 'rgba(128, 98, 66, 0.28)');
    dust.addColorStop(1.0, 'rgba(72, 52, 34, 0.45)');
    ctx.fillStyle = dust;
    ctx.fillRect(0, 0, size, size);

    // Organic frayed/tattered desert cloak bottom edge via destination-out masking
    ctx.globalCompositeOperation = 'destination-out';
    for (let x = 0; x < size; x += 2) {
      const notch =
        Math.abs(Math.sin(x * 0.085)) * 18 +
        Math.abs(Math.cos(x * 0.21)) * 10 +
        (x % 6 === 0 ? 5 : 0);
      ctx.fillRect(x, size - notch, 2.5, notch + 2);
    }
    ctx.globalCompositeOperation = 'source-over';

    this.jubbaFabricMap = new THREE.CanvasTexture(c);
    this.jubbaFabricMap.colorSpace = THREE.SRGBColorSpace;
  }

  private createBaleenIrisTexture(): void {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const cx = size * 0.5;
    const cy = size * 0.5;
    ctx.clearRect(0, 0, size, size);

    const strands = 160;
    for (let i = 0; i < strands; i++) {
      const a = (i / strands) * Math.PI * 2 + Math.sin(i * 19.7) * 0.015;
      const innerR = size * (0.14 + Math.abs(Math.sin(i * 7.3)) * 0.11);
      const outerR = size * 0.49;

      const grad = ctx.createLinearGradient(
        cx + Math.cos(a) * outerR,
        cy + Math.sin(a) * outerR,
        cx + Math.cos(a) * innerR,
        cy + Math.sin(a) * innerR,
      );
      grad.addColorStop(0, 'rgba(138, 114, 86, 0.96)');
      grad.addColorStop(0.55, 'rgba(228, 206, 170, 0.85)');
      grad.addColorStop(1, 'rgba(244, 232, 204, 0.0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = i % 3 === 0 ? 2.1 : 1.0;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR);
      ctx.lineTo(cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR);
      ctx.stroke();
    }

    this.baleenIrisMap = new THREE.CanvasTexture(c);
    this.baleenIrisMap.colorSpace = THREE.SRGBColorSpace;
  }

  private buildLightingAndSky(): void {
    const hemi = new THREE.HemisphereLight(0xffe9c4, 0x804f29, 0.95);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffe2b6, 2.3);
    sun.position.set(-70, 78, -58);
    sun.castShadow = true;
    const shadowRes = this.profile.shadowMapSize;
    sun.shadow.mapSize.width = shadowRes;
    sun.shadow.mapSize.height = shadowRes;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 260;
    const frustum = this.profile.shadowFrustum;
    sun.shadow.camera.left = -frustum;
    sun.shadow.camera.right = frustum;
    sun.shadow.camera.top = frustum;
    sun.shadow.camera.bottom = -frustum;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = this.profile.softShadows ? 0.04 : 0.08;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sunLight = sun;

    // Gentle warm sky fill so shaded armor flanks stay richly sculpted instead of crushed black
    const fill = new THREE.DirectionalLight(0xe6af75, 0.68);
    fill.position.set(85, 38, 100);
    this.scene.add(fill);

    const skyGeo = new THREE.SphereGeometry(520, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x8e5630) },
        midColor: { value: new THREE.Color(0xd28f4e) },
        bottomColor: { value: new THREE.Color(0xe6b575) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPos;
        void main() {
          float h = normalize(vWorldPos).y;
          vec3 col = mix(bottomColor, midColor, smoothstep(-0.05, 0.25, h));
          col = mix(col, topColor, smoothstep(0.25, 0.85, h));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));

    const sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(22, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff0c4, fog: false }),
    );
    sunDisc.position.set(-220, 165, -260);
    this.scene.add(sunDisc);

    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(10, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xead5b7, fog: false, transparent: true, opacity: 0.55 }),
    );
    moon.position.set(160, 190, -290);
    this.scene.add(moon);
  }

  private buildDesertTerrain(): void {
    const outerRadius = ARENA_RADIUS + 140;
    const segs = this.profile.terrainSegments;
    const geo = new THREE.PlaneGeometry(outerRadius * 2, outerRadius * 2, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, getDuneHeight(pos.getX(i), pos.getZ(i)));
    }
    geo.computeVertexNormals();

    const mat = this.makeSurfaceMat({
      map: this.sandColorMap,
      bumpMap: this.sandBumpMap,
      bumpScale: 0.22,
      roughness: 0.95,
      metalness: 0.0,
      color: 0xffffff,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    const ringGeo = new THREE.RingGeometry(ARENA_RADIUS - 0.9, ARENA_RADIUS + 0.6, 128);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.22;
    this.scene.add(ring);
  }

  private buildShieldWall(): void {
    const count = 88;
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const rockMat = this.makeSurfaceMat({
      color: 0x5c3c28,
      roughness: 0.96,
      metalness: 0.04,
      flatShading: true,
    });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, count);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const dist = ARENA_RADIUS + 6.5 + Math.sin(i * 11.7) * 2.5;
      const sx = 6.5 + Math.abs(Math.sin(i * 5.3)) * 5.5;
      const sy = 6.0 + Math.abs(Math.cos(i * 3.7)) * 12.0;
      const sz = 6.0 + Math.abs(Math.cos(i * 8.1)) * 5.0;
      dummy.position.set(Math.cos(a) * dist, sy * 0.32, Math.sin(a) * dist);
      dummy.rotation.set(Math.sin(i) * 0.25, a + i * 0.3, Math.cos(i * 2) * 0.2);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      rocks.setMatrixAt(i, dummy.matrix);

      const shade = 0.8 + (i % 5) * 0.08;
      this.tempColor.setHex(0x5d3d28).multiplyScalar(shade);
      rocks.setColorAt(i, this.tempColor);
    }
    rocks.instanceMatrix.needsUpdate = true;
    if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
    this.scene.add(rocks);
  }

  private buildWormPools(): void {
    // Verified outward-facing triangle winding (a, b, c) and (b, d, c); static shared index + UV buffers
    const radialSegs = this.ringTables.radialSegs;
    const ringVerts = this.ringTables.ringVerts;
    const sharedIndexAttr = new THREE.BufferAttribute(buildTubeIndices(MAX_TUBE_RINGS, radialSegs), 1);
    const sharedUvAttr = new THREE.BufferAttribute(buildTubeUVs(MAX_TUBE_RINGS, radialSegs), 2);

    for (let i = 0; i < MAX_WORM_MESHES; i++) {
      const geo = new THREE.BufferGeometry();
      const vertCount = MAX_TUBE_RINGS * ringVerts;
      const positions = new Float32Array(vertCount * 3);
      const normals = new Float32Array(vertCount * 3);

      const posAttr = new THREE.BufferAttribute(positions, 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      const normAttr = new THREE.BufferAttribute(normals, 3);
      normAttr.setUsage(THREE.DynamicDrawUsage);

      geo.setAttribute('position', posAttr);
      geo.setAttribute('normal', normAttr);
      geo.setAttribute('uv', sharedUvAttr);
      geo.setIndex(sharedIndexAttr);
      geo.setDrawRange(0, 0);
      // Manually maintained bounding sphere → real frustum culling (main + shadow pass)
      const bounds = new THREE.Sphere(new THREE.Vector3(), 1);
      geo.boundingSphere = bounds;

      const mat = this.makeSurfaceMat({
        color: 0xffffff,
        map: this.wormSkinColorMap,
        bumpMap: this.wormSkinBumpMap,
        bumpScale: 0.54,
        roughnessMap: this.wormSkinRoughnessMap,
        roughness: 0.9,
        metalness: 0.04,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = true;
      mesh.visible = false;
      this.scene.add(mesh);

      this.wormTubes.push({ mesh, geo, mat, positions, normals, posAttr, normAttr, bounds });
    }

    // Soft feathered sand-swell patch texture (blends smoothly into desert — zero hard orange banana seam!)
    const swellCanvas = document.createElement('canvas');
    swellCanvas.width = 128;
    swellCanvas.height = 128;
    const sctx = swellCanvas.getContext('2d')!;
    const sg = sctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    sg.addColorStop(0.0, 'rgba(248, 210, 148, 0.72)');
    sg.addColorStop(0.45, 'rgba(218, 158, 92, 0.48)');
    sg.addColorStop(0.78, 'rgba(130, 74, 30, 0.24)');
    sg.addColorStop(1.0, 'rgba(130, 74, 30, 0.0)');
    sctx.fillStyle = sg;
    sctx.fillRect(0, 0, 128, 128);
    const swellTex = new THREE.CanvasTexture(swellCanvas);

    const swellGeo = new THREE.PlaneGeometry(1, 1);
    swellGeo.rotateX(-Math.PI / 2);
    const swellMat = new THREE.MeshBasicMaterial({
      map: swellTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.moundInstanced = new THREE.InstancedMesh(swellGeo, swellMat, MAX_SUBMERGED_MOUNDS);
    this.moundInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.moundInstanced.frustumCulled = false;
    this.moundInstanced.count = 0;
    this.scene.add(this.moundInstanced);

    // Flush straight-walled cylindrical bore-tunnel maw (1:1 match to tube radius 1.00 — ZERO bulb/sphere flare!)
    const funnelPoints: THREE.Vector2[] = [
      new THREE.Vector2(1.0, -0.52),  // Exact 1:1 flush join to straight tube ring 0
      new THREE.Vector2(1.0, 0.42),   // Strictly straight outer cylindrical bore wall
      new THREE.Vector2(0.95, 0.58),  // Flat-cut armored bevel rim
      new THREE.Vector2(0.84, 0.58),  // Inner sharp throat lip
      new THREE.Vector2(0.76, 0.3),   // Abyssal funnel slope inward
      new THREE.Vector2(0.46, -0.2),
      new THREE.Vector2(0.08, -0.82),
    ];
    const funnelGeo = new THREE.LatheGeometry(funnelPoints, 32);
    const gulletGeo = new THREE.ConeGeometry(0.78, 1.55, 24);
    // 56 slender outer baleen needles + 36 recessed inner bristles, each ring baked into ONE mesh
    const outerToothGeo = new THREE.ConeGeometry(0.025, 0.58, 4);
    const innerToothGeo = new THREE.ConeGeometry(0.018, 0.44, 4);
    const outerTeethGeo = this.bakeRadialTeeth(outerToothGeo, 56, 0.58, Math.PI * 0.54, 0);
    const innerTeethGeo = this.bakeRadialTeeth(innerToothGeo, 36, 0.46, Math.PI * 0.56, 0.5);
    outerToothGeo.dispose();
    innerToothGeo.dispose();
    const irisGeo = new THREE.CircleGeometry(0.86, 32);
    irisGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < MAX_WORM_MESHES; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const outerMat = this.makeSurfaceMat({
        color: 0x9f8669,
        map: this.wormSkinColorMap,
        bumpMap: this.wormSkinBumpMap,
        bumpScale: 0.42,
        roughnessMap: this.wormSkinRoughnessMap,
        roughness: 0.9,
        metalness: 0.03,
      });
      const teethMat = this.makeSurfaceMat({
        color: 0xede0c8,
        roughness: 0.44,
        metalness: 0.03,
      });
      const gulletMat = this.makeSurfaceMat({
        color: 0x100705,
        roughness: 1.0,
      });

      const funnel = new THREE.Mesh(funnelGeo, outerMat);
      funnel.castShadow = true;
      funnel.receiveShadow = true;
      group.add(funnel);

      const gullet = new THREE.Mesh(gulletGeo, gulletMat);
      gullet.rotation.x = Math.PI;
      gullet.position.y = -0.15;
      group.add(gullet);

      const irisMat = new THREE.MeshBasicMaterial({
        map: this.baleenIrisMap,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const iris = new THREE.Mesh(irisGeo, irisMat);
      iris.position.y = 0.44;
      group.add(iris);

      // Outer baleen needles tucked neatly inside radius 0.84 pointing sharply inward (single draw)
      const outerTeethGroup = new THREE.Mesh(outerTeethGeo, teethMat);
      outerTeethGroup.position.y = 0.5;
      group.add(outerTeethGroup);

      // Recessed inner baleen bristles (single draw)
      const innerTeethGroup = new THREE.Mesh(innerTeethGeo, teethMat);
      innerTeethGroup.position.y = 0.3;
      group.add(innerTeethGroup);

      this.scene.add(group);
      this.headPool.push({
        group,
        outerMat,
        teethMat,
        outerTeethGroup,
        innerTeethGroup,
      });
    }

    // Telegraph seismic boiling sand mounds & subtle liquid-sand tremor rings
    const ringGeo1 = new THREE.RingGeometry(0.84, 1.0, 36);
    ringGeo1.rotateX(-Math.PI / 2);
    const teleMoundGeo = new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);

    for (let i = 0; i < MAX_TELEGRAPH_RINGS; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const mat1 = new THREE.MeshBasicMaterial({
        color: 0xf4c272,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mat2 = new THREE.MeshBasicMaterial({
        color: 0xf9a03f,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const teleMoundMat = this.makeSurfaceMat({
        color: 0xf0cfa0,
        map: this.sandColorMap,
        bumpMap: this.sandBumpMap,
        bumpScale: 0.28,
        roughness: 0.96,
      });

      const ring1 = new THREE.Mesh(ringGeo1, mat1);
      const ring2 = new THREE.Mesh(ringGeo1, mat2);
      const mound = new THREE.Mesh(teleMoundGeo, teleMoundMat);
      mound.receiveShadow = true;

      group.add(ring1, ring2, mound);
      this.scene.add(group);
      this.telegraphPool.push({ group, ring1, ring2, mound, mat1, mat2 });
    }
  }

  private buildFurrowPool(): void {
    // Soft circular/ovoid radial furrow decal (zero stair-stepping rectangular edges!)
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    g.addColorStop(0.0, 'rgba(72, 34, 12, 0.36)');
    g.addColorStop(0.45, 'rgba(92, 46, 18, 0.26)');
    g.addColorStop(0.75, 'rgba(246, 204, 138, 0.2)');
    g.addColorStop(1.0, 'rgba(246, 204, 138, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);

    const tex = new THREE.CanvasTexture(c);
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });

    this.furrowInstanced = new THREE.InstancedMesh(geo, mat, MAX_FURROW_STAMPS);
    this.furrowInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.furrowInstanced.frustumCulled = false;
    this.furrowInstanced.count = 0;
    this.scene.add(this.furrowInstanced);

    for (let i = 0; i < MAX_FURROW_STAMPS; i++) {
      this.furrows.push({ x: 0, y: 0, z: 0, angle: 0, width: 1, age: 99, active: false });
    }
  }

  private buildFremenRider(): void {
    const group = new THREE.Group();
    const bodyGroup = new THREE.Group();
    bodyGroup.rotation.order = 'YXZ';

    // Authentic Dune Fremen desert costume: dark charcoal ribbed stillsuit under sand-taupe Jubba cloak & headscarf
    const stillsuitMat = this.makeSurfaceMat({ color: 0x242629, roughness: 0.88, metalness: 0.08 });
    const harnessMat = this.makeSurfaceMat({ color: 0x453528, roughness: 0.86, metalness: 0.06 });
    const scarfMat = this.makeSurfaceMat({ color: 0xc2ae8c, roughness: 0.94 });
    const jubbaMat = this.makeSurfaceMat({
      color: 0xb8a180,
      map: this.jubbaFabricMap,
      roughness: 0.96,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
    });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const metalMat = this.makeSurfaceMat({ color: 0xd8d3ca, metalness: 0.84, roughness: 0.25 });
    const crysMat = this.makeSurfaceMat({ color: 0xf0e7d6, roughness: 0.28, metalness: 0.1 });

    // Dark charcoal stillsuit torso & braced legs
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.48, 1.38, 10), stillsuitMat);
    torso.position.set(0, 0.92, -0.08);
    torso.rotation.x = -0.2;
    torso.castShadow = true;
    bodyGroup.add(torso);

    // Shoulder desert mantle wrap (Jubba draped over shoulders)
    const mantle = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.64, 0.58, 10), scarfMat);
    mantle.position.set(0, 1.34, -0.1);
    mantle.rotation.x = -0.22;
    mantle.castShadow = true;
    bodyGroup.add(mantle);

    // Utility waist harness + milky-ivory Crysknife sheath at hip
    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.065, 6, 14), harnessMat);
    belt.rotation.x = Math.PI * 0.46;
    belt.position.set(0, 0.78, -0.04);
    bodyGroup.add(belt);

    const sheath = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.025, 0.78, 6), crysMat);
    sheath.position.set(0.48, 0.72, -0.12);
    sheath.rotation.set(0.65, 0, -0.25);
    bodyGroup.add(sheath);

    const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.12, 0.94, 6), stillsuitMat);
    legL.position.set(0.46, 0.36, 0.2);
    legL.rotation.set(0.45, 0, 0.35);
    legL.castShadow = true;
    const legR = legL.clone();
    legR.position.x = -0.46;
    legR.rotation.z = -0.35;
    bodyGroup.add(legL, legR);

    // Wrapped sand-khaki Fremen headscarf (ishwan) leaving narrow dark slit for eyes
    const headWrap = new THREE.Mesh(new THREE.SphereGeometry(0.4, 12, 10), scarfMat);
    headWrap.scale.set(0.96, 1.12, 1.16);
    headWrap.position.set(0, 1.82, -0.04);
    headWrap.castShadow = true;
    bodyGroup.add(headWrap);

    // Lower face wrap & catchtube breathing mask
    const mask = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.28, 8), stillsuitMat);
    mask.position.set(0, 1.66, 0.14);
    bodyGroup.add(mask);

    // Narrow shadowed eye slit + subtle sapphire Eyes of Ibad
    const eyeSlit = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.1, 0.14), stillsuitMat);
    eyeSlit.position.set(0, 1.83, 0.34);
    bodyGroup.add(eyeSlit);

    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.046, 6, 6), eyeMat);
    eyeL.position.set(0.095, 1.83, 0.41);
    const eyeR = eyeL.clone();
    eyeR.position.x = -0.095;
    bodyGroup.add(eyeL, eyeR);

    // Stillsuit arms gripping Maker Hook reins (local -X is rider's RIGHT, +X is rider's LEFT)
    this.armRight = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.078, 1.02, 6), stillsuitMat);
    this.armRight.position.set(-0.44, 1.3, 0.36);
    this.armRight.rotation.set(Math.PI * 0.42, 0, 0.18);
    this.armRight.castShadow = true;
    this.armLeft = this.armRight.clone();
    this.armLeft.position.x = 0.44;
    this.armLeft.rotation.z = -0.18;
    bodyGroup.add(this.armRight, this.armLeft);

    this.handRightAnchor = new THREE.Object3D();
    this.handRightAnchor.position.set(-0.44, 1.18, 0.84);
    this.handLeftAnchor = new THREE.Object3D();
    this.handLeftAnchor.position.set(0.44, 1.18, 0.84);
    bodyGroup.add(this.handRightAnchor, this.handLeftAnchor);

    // Voluminous frayed desert Jubba cloak billowing smoothly behind the rider
    const cloakGeo = new THREE.PlaneGeometry(1.55, 4.3, 5, 12);
    cloakGeo.translate(0, -2.15, 0);
    cloakGeo.rotateX(Math.PI * 0.57);
    const cp = cloakGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < cp.count; i++) {
      const z = cp.getZ(i);
      const x = cp.getX(i);
      const t = Math.min(1, Math.abs(z) / 4.3);
      const widthScale = 0.55 + t * 0.72;
      cp.setX(i, x * widthScale);
      // Soft draped parabolic arch curving over worm back
      const cup = -Math.abs(x) * 0.25;
      cp.setY(i, cp.getY(i) - t * t * 0.92 + cup * (1 - t * 0.4));
    }
    this.cloakBasePos = new Float32Array(cp.array);
    this.cloakMesh = new THREE.Mesh(cloakGeo, jubbaMat);
    this.cloakMesh.position.set(0, 1.48, -0.32);
    this.cloakMesh.castShadow = true;
    bodyGroup.add(this.cloakMesh);

    const ropeGeo = new THREE.CylinderGeometry(0.042, 0.042, 1, 5);
    const hookGeo = new THREE.TorusGeometry(0.26, 0.052, 6, 12, Math.PI * 1.1);
    this.ropeLeft = new THREE.Mesh(ropeGeo, metalMat);
    this.ropeRight = new THREE.Mesh(ropeGeo, metalMat);
    this.hookLeft = new THREE.Mesh(hookGeo, metalMat);
    this.hookRight = new THREE.Mesh(hookGeo, metalMat);
    this.scene.add(this.ropeLeft, this.ropeRight, this.hookLeft, this.hookRight);

    const seamGeo = new THREE.PlaneGeometry(1.75, 0.26);
    seamGeo.rotateX(-Math.PI / 2);
    this.priedSeamMesh = new THREE.Mesh(
      seamGeo,
      new THREE.MeshBasicMaterial({ color: 0xe6c8a8, transparent: true, opacity: 0.62 }),
    );
    this.scene.add(this.priedSeamMesh);

    if (!this.profile.riderShadows) {
      // Tiny rider parts add many shadow-pass draws for almost no visible shadow on phones
      bodyGroup.traverse((o) => {
        o.castShadow = false;
      });
    }

    this.riderBodyGroup = bodyGroup;
    group.add(bodyGroup);
    this.riderGroup = group;
    this.scene.add(group);
  }

  private buildSpicePool(): void {
    const geo = new THREE.OctahedronGeometry(1, 0);
    const mat = this.makeSurfaceMat({
      color: 0xffffff,
      emissive: 0x5c2b04,
      emissiveIntensity: 0.6,
      roughness: 0.25,
      metalness: 0.3,
    });
    this.spiceInstanced = new THREE.InstancedMesh(geo, mat, MAX_SPICE_INSTANCES);
    this.spiceInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.spiceInstanced.frustumCulled = false;
    this.spiceInstanced.count = 0;
    this.scene.add(this.spiceInstanced);
  }

  private buildParticleSystems(): void {
    // 1. Soft round sand grains (zero square blocks!)
    const maxGrains = this.profile.maxGrains;
    this.grainPositions = new Float32Array(maxGrains * 3);
    this.grainColors = new Float32Array(maxGrains * 3);
    const gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute('position', new THREE.BufferAttribute(this.grainPositions, 3).setUsage(THREE.DynamicDrawUsage));
    gGeo.setAttribute('color', new THREE.BufferAttribute(this.grainColors, 3).setUsage(THREE.DynamicDrawUsage));
    gGeo.setDrawRange(0, 0);
    const gMat = new THREE.PointsMaterial({
      map: this.roundGrainMap,
      size: 1.55,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.grainPoints = new THREE.Points(gGeo, gMat);
    this.grainPoints.frustumCulled = false;
    this.scene.add(this.grainPoints);

    for (let i = 0; i < maxGrains; i++) {
      this.grains.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        color: new THREE.Color(0xe6b877),
      });
    }

    // 2. Volumetric backlit golden dust-plume veil billowing around the sandworm
    const maxPlumes = this.profile.maxPlumes;
    this.plumePositions = new Float32Array(maxPlumes * 3);
    this.plumeColors = new Float32Array(maxPlumes * 3);
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(this.plumePositions, 3).setUsage(THREE.DynamicDrawUsage));
    pGeo.setAttribute('color', new THREE.BufferAttribute(this.plumeColors, 3).setUsage(THREE.DynamicDrawUsage));
    pGeo.setDrawRange(0, 0);
    const pMat = new THREE.PointsMaterial({
      map: this.dustPlumeMap,
      size: this.profile.plumeSize,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.plumePoints = new THREE.Points(pGeo, pMat);
    this.plumePoints.frustumCulled = false;
    this.scene.add(this.plumePoints);

    for (let i = 0; i < maxPlumes; i++) {
      this.plumes.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        color: new THREE.Color(0xf7d08f),
      });
    }
  }

  private buildAmbientDust(): void {
    const dustCount = this.profile.ambientDustCount;
    this.dustPositions = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      this.dustPositions[i * 3] = (Math.random() - 0.5) * AMBIENT_BOX_XZ;
      this.dustPositions[i * 3 + 1] = 1.5 + Math.random() * AMBIENT_BOX_Y;
      this.dustPositions[i * 3 + 2] = (Math.random() - 0.5) * AMBIENT_BOX_XZ;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.dustPositions, 3));
    const mat = new THREE.PointsMaterial({
      map: this.roundGrainMap,
      color: 0xf7dfb4,
      size: 0.95,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.ambientDust = new THREE.Points(geo, mat);
    this.ambientDust.frustumCulled = false;
    this.scene.add(this.ambientDust);
  }

  private spawnGrain(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    hexColor: number,
  ): void {
    const n = this.grains.length;
    for (let k = 0; k < n; k++) {
      const idx = (this.grainCursor + k) % n;
      const p = this.grains[idx];
      if (!p.active) {
        this.grainCursor = (idx + 1) % n;
        p.active = true;
        p.x = x;
        p.y = y;
        p.z = z;
        p.vx = vx;
        p.vy = vy;
        p.vz = vz;
        p.life = life;
        p.maxLife = life;
        p.color.setHex(hexColor);
        return;
      }
    }
  }

  private spawnPlume(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    hexColor: number,
  ): void {
    const n = this.plumes.length;
    for (let k = 0; k < n; k++) {
      const idx = (this.plumeCursor + k) % n;
      const p = this.plumes[idx];
      if (!p.active) {
        this.plumeCursor = (idx + 1) % n;
        p.active = true;
        p.x = x;
        p.y = y;
        p.z = z;
        p.vx = vx;
        p.vy = vy;
        p.vz = vz;
        p.life = life;
        p.maxLife = life;
        p.color.setHex(hexColor);
        return;
      }
    }
  }

  private spawnBurst3D(
    x: number,
    z: number,
    count: number,
    hexColor: number,
    speedH: number,
    speedV: number,
    life: number,
    withPlumes = false,
  ): void {
    const baseY = getDuneHeight(x, z) + 0.45;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sh = (0.3 + Math.random() * 0.7) * speedH;
      const sv = (0.4 + Math.random() * 0.8) * speedV;
      this.spawnGrain(
        x + Math.cos(a) * 0.8,
        baseY,
        z + Math.sin(a) * 0.8,
        Math.cos(a) * sh,
        sv,
        Math.sin(a) * sh,
        life * (0.6 + Math.random() * 0.5),
        hexColor,
      );
    }
    if (withPlumes) {
      const pCount = Math.min(this.profile.burstPlumeCap, Math.ceil(count * 0.3));
      for (let i = 0; i < pCount; i++) {
        const a = Math.random() * Math.PI * 2;
        const sh = (0.2 + Math.random() * 0.6) * speedH * 0.6;
        this.spawnPlume(
          x + Math.cos(a) * 1.6,
          baseY + 1.2,
          z + Math.sin(a) * 1.6,
          Math.cos(a) * sh + 2.2,
          3.2 + Math.random() * 4.2,
          Math.sin(a) * sh + 0.9,
          1.3 + Math.random() * 0.65,
          0xf2c683,
        );
      }
    }
  }

  public mount(container: HTMLElement): void {
    container.appendChild(this.renderer.domElement);
    this.setActive(this.active);
  }

  public setActive(active: boolean): void {
    this.active = active;
    this.renderer.domElement.style.display = active ? 'block' : 'none';
  }

  public resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height, false);
    this.renderer.domElement.style.width = `${this.width}px`;
    this.renderer.domElement.style.height = `${this.height}px`;
  }

  public setZoom(zoomFactor: number): void {
    this.targetZoom = zoomFactor;
  }

  public handleEvents(events: GameEvent[], state: GameState): void {
    const player = state.player;
    for (const ev of events) {
      switch (ev.type) {
        case 'SPICE_COLLECT':
          this.spawnBurst3D(
            ev.x,
            ev.z,
            ev.kind === 'ambient' ? 10 : 18,
            ev.kind === 'blow' ? 0x38bdf8 : 0xfbbf24,
            10,
            11,
            0.55,
          );
          break;
        case 'SUB_SAND_CROSSING':
          this.spawnBurst3D(ev.x, ev.z, 22, 0x38bdf8, 12, 13, 0.7, true);
          break;
        case 'WORM_DIVE':
          this.spawnBurst3D(ev.x, ev.z, 34, 0xe0aa6b, 14, 13, 0.9, true);
          break;
        case 'WORM_BREACH': {
          this.spawnBurst3D(ev.x, ev.z, 72, 0xf2ca8b, 22, 26, 1.15, true);
          const dist = Math.hypot(ev.x - player.x, ev.z - player.z);
          if (dist < 85) {
            this.shake = Math.min(2.8, this.shake + (1 - dist / 85) * 1.9);
          }
          break;
        }
        case 'RIVAL_TAKEDOWN':
          this.spawnBurst3D(ev.x, ev.z, 84, 0xfbbf24, 24, 26, 1.25, true);
          this.shake = Math.min(3.2, this.shake + 2.4);
          break;
        case 'PLAYER_DEATH':
          this.spawnBurst3D(ev.x, ev.z, 90, 0xf97316, 20, 22, 1.3, true);
          this.shake = 3.0;
          break;
        case 'SPICE_BLOW':
          this.spawnBurst3D(ev.x, ev.z, 48, 0x38bdf8, 16, 18, 1.15, true);
          break;
      }
    }
  }

  private buildWormTubeMesh(worm: Worm, visual: WormTubeVisual): void {
    // Analytic positions + outward normals for active rings only (no computeVertexNormals, no UV churn)
    const res = writeTubeRings(
      worm.segments,
      MAX_TUBE_RINGS,
      this.ringTables,
      visual.positions,
      visual.normals,
      getDuneHeight,
      DEPTH_SCALE,
      TUBE_GIRTH,
      this.tubeCenterYs,
      this.tubeResult,
    );
    if (res.ringCount < 2) {
      visual.mesh.visible = false;
      return;
    }

    const activeComponents = res.ringCount * this.ringTables.ringVerts * 3;
    visual.mesh.visible = true;
    visual.mat.color.set(worm.colors.bodyPrimary);
    visual.geo.setDrawRange(0, (res.ringCount - 1) * this.ringTables.radialSegs * 6);
    visual.posAttr.clearUpdateRanges();
    visual.posAttr.addUpdateRange(0, activeComponents);
    visual.posAttr.needsUpdate = true;
    visual.normAttr.clearUpdateRanges();
    visual.normAttr.addUpdateRange(0, activeComponents);
    visual.normAttr.needsUpdate = true;
    visual.bounds.center.set(res.centerX, res.centerY, res.centerZ);
    visual.bounds.radius = res.radius;
  }

  /** Uploads only the compacted active particle range. */
  private commitPoints(points: THREE.Points, count: number): void {
    const geo = points.geometry;
    geo.setDrawRange(0, count);
    if (count <= 0) return;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const col = geo.attributes.color as THREE.BufferAttribute;
    pos.clearUpdateRanges();
    pos.addUpdateRange(0, count * 3);
    pos.needsUpdate = true;
    col.clearUpdateRanges();
    col.addUpdateRange(0, count * 3);
    col.needsUpdate = true;
  }

  public render(state: GameState, dt: number): void {
    if (!this.active) return;

    const clampedDt = Math.min(0.05, Math.max(0, dt));
    const player = state.player;

    for (const vt of this.wormTubes) vt.mesh.visible = false;
    for (const h of this.headPool) h.group.visible = false;
    for (const t of this.telegraphPool) t.group.visible = false;

    let tubeIdx = 0;
    let moundIdx = 0;
    let teleIdx = 0;

    const processWorm = (worm: Worm): void => {
      const segs = worm.segments;
      if (segs.length < 2) return;

      if (tubeIdx < MAX_WORM_MESHES) {
        // Fully buried rivals are hidden by the dunes anyway — skip CPU rebuild, upload and draw
        const buried = worm !== player && maxSegmentY(segs) < BURIED_TUBE_Y;
        if (!buried) this.buildWormTubeMesh(worm, this.wormTubes[tubeIdx]);

        const head = segs[0];
        const neck = segs[1];
        const hTerrain = getDuneHeight(head.x, head.z);
        const nTerrain = getDuneHeight(neck.x, neck.z);
        const hy = hTerrain + head.y * DEPTH_SCALE + head.radius * 0.24;
        const ny = nTerrain + neck.y * DEPTH_SCALE + neck.radius * 0.24;

        this.tempDir.set(head.x - neck.x, hy - ny, head.z - neck.z);
        if (this.tempDir.lengthSq() > 1e-5) this.tempDir.normalize();
        else this.tempDir.set(Math.cos(head.angle), 0, Math.sin(head.angle));

        const assembly = this.headPool[tubeIdx];
        assembly.group.visible = head.y > -0.82;
        assembly.group.position.set(head.x, hy, head.z);
        this.tempAlignQuat.setFromUnitVectors(this.tempUp, this.tempDir);
        this.tempPitchQuat.setFromAxisAngle(this.tempXAxis, 0.0);
        assembly.group.quaternion.copy(this.tempAlignQuat).multiply(this.tempPitchQuat);
        // Exact 1:1 scale match to tube body girth (1.16) — one unbroken terrifying armored cylinder!
        assembly.group.scale.setScalar(head.radius * TUBE_GIRTH);
        assembly.outerMat.color.set(worm.colors.bodyPrimary);
        assembly.teethMat.color.set(worm.colors.teeth);
        const mawPulse = 1 + Math.sin(state.time * (worm.boosting ? 11 : 4.5)) * 0.03;
        assembly.outerTeethGroup.scale.set(mawPulse, 1, mawPulse);
        assembly.innerTeethGroup.scale.set(1 / mawPulse, 1, 1 / mawPulse);
        tubeIdx++;
      }

      // Soft feathered terrain-hugging sand-swell patches (seamless blend into desert floor!)
      const moundStride = this.profile.moundStride;
      const strideScale = moundStride > 1 ? 1.12 : 1.0;
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        if (seg.y >= SURFACE_COLLISION_Y || moundIdx >= MAX_SUBMERGED_MOUNDS) continue;
        if (moundStride > 1 && i >= 4 && i % moundStride !== 0) continue;
        const terrainY = getDuneHeight(seg.x, seg.z);
        const bowBoost = (i < 4 ? 1.24 - i * 0.06 : 1.0) * strideScale;
        this.dummyObj.position.set(seg.x, terrainY + 0.14, seg.z);
        this.dummyObj.rotation.set(0, Math.atan2(Math.cos(seg.angle), Math.sin(seg.angle)), 0);
        this.dummyObj.scale.set(seg.radius * 3.4 * bowBoost, 1, seg.radius * 3.8 * bowBoost);
        this.dummyObj.updateMatrix();
        this.moundInstanced.setMatrixAt(moundIdx++, this.dummyObj.matrix);
      }

      if (worm.burrowState === 'TELEGRAPH' && teleIdx < MAX_TELEGRAPH_RINGS) {
        const vis = this.telegraphPool[teleIdx++];
        const p = worm.telegraphProgress;
        const ty = getDuneHeight(worm.x, worm.z);
        vis.group.visible = true;
        vis.group.position.set(worm.x, ty + 0.12, worm.z);

        const w1 = (state.time * 2.0) % 1;
        const w2 = (state.time * 2.0 + 0.5) % 1;
        const s1 = worm.radius * (1.4 + w1 * 4.6);
        const s2 = worm.radius * (1.4 + w2 * 4.6);
        vis.ring1.scale.set(s1, 1, s1);
        vis.ring2.scale.set(s2, 1, s2);
        vis.mat1.opacity = (1 - w1) * (0.58 + p * 0.35);
        vis.mat2.opacity = (1 - w2) * 0.62;

        const mScale = 0.9 + p * 1.35 + Math.sin(state.time * 18) * 0.08;
        vis.mound.scale.set(worm.radius * 2.1 * mScale, 0.5 + p * 0.95, worm.radius * 2.1 * mScale);
      }
    };

    if (player.alive) processWorm(player);
    for (const r of state.rivals) processWorm(r);

    this.moundInstanced.count = moundIdx;
    this.moundInstanced.instanceMatrix.needsUpdate = true;

    // Soft feathered overlapping ovoid furrows (smooth continuous sand trench!)
    if (state.status !== 'PAUSED') {
      this.furrowAccum += clampedDt;
      if (this.furrowAccum >= this.profile.furrowInterval) {
        this.furrowAccum = 0;
        const stampFurrow = (w: Worm): void => {
          const seg = w.segments[3];
          if (!seg || seg.y < SURFACE_COLLISION_Y) return;
          const f = this.furrows[this.furrowWriteIdx];
          this.furrowWriteIdx = (this.furrowWriteIdx + 1) % MAX_FURROW_STAMPS;
          f.active = true;
          f.age = 0;
          f.x = seg.x;
          f.z = seg.z;
          f.y = getDuneHeight(seg.x, seg.z) + 0.09;
          f.angle = seg.angle;
          f.width = seg.radius * 3.1;
        };
        if (player.alive) stampFurrow(player);
        for (const r of state.rivals) stampFurrow(r);
      }
    }

    let fCount = 0;
    for (let i = 0; i < this.furrows.length; i++) {
      const f = this.furrows[i];
      if (!f.active) continue;
      if (state.status !== 'PAUSED') f.age += clampedDt;
      if (f.age >= FURROW_LIFETIME) {
        f.active = false;
        continue;
      }
      const fade = 1 - f.age / FURROW_LIFETIME;
      const sc = f.width * (0.65 + fade * 0.45);
      this.dummyObj.position.set(f.x, f.y, f.z);
      this.dummyObj.rotation.set(0, Math.atan2(Math.cos(f.angle), Math.sin(f.angle)), 0);
      this.dummyObj.scale.set(sc, 1, sc * 1.15);
      this.dummyObj.updateMatrix();
      this.furrowInstanced.setMatrixAt(fCount++, this.dummyObj.matrix);
    }
    this.furrowInstanced.count = fCount;
    this.furrowInstanced.instanceMatrix.needsUpdate = true;

    // Fremen rider perched >= 2 rings behind head, banking dynamically into turns like Dune
    if (player.alive && player.segments.length >= 5) {
      this.riderGroup.visible = true;
      this.ropeLeft.visible = true;
      this.ropeRight.visible = true;
      this.hookLeft.visible = true;
      this.hookRight.visible = true;
      this.priedSeamMesh.visible = true;

      if (state.status !== 'PAUSED') {
        const rawLean = Math.max(-1, Math.min(1, player.angularVel / Math.max(0.1, player.turnRate)));
        this.riderLean += (rawLean - this.riderLean) * (1 - Math.exp(-8.5 * clampedDt));
      }

      const rideSeg = player.segments[4];
      const hookSeg = player.segments[2];
      const tubeR = rideSeg.radius * 1.16;
      const cylCenterY = getDuneHeight(rideSeg.x, rideSeg.z) + rideSeg.radius * 0.24;
      this.riderGroup.position.set(rideSeg.x, cylCenterY, rideSeg.z);
      const yaw = Math.atan2(Math.cos(rideSeg.angle), Math.sin(rideSeg.angle));
      this.riderGroup.rotation.set(0, yaw, 0);

      // Slide and bank rider along curved worm flank into the turning direction
      const flankAngle = this.riderLean * 0.34;
      this.riderBodyGroup.position.set(
        -Math.sin(flankAngle) * tubeR,
        Math.cos(flankAngle) * tubeR - 0.04,
        0,
      );
      this.riderBodyGroup.rotation.z = this.riderLean * 0.72;
      this.riderBodyGroup.rotation.x = 0.06 + Math.abs(this.riderLean) * 0.24 + (player.boosting ? 0.14 : 0);
      this.riderBodyGroup.rotation.y = -this.riderLean * 0.26;

      // Asymmetric Maker Hook arm pull during turns
      const pullR = Math.max(0, this.riderLean);
      const pullL = Math.max(0, -this.riderLean);
      this.armRight.position.set(
        -0.44 - this.riderLean * 0.06,
        1.3 - pullR * 0.12 + pullL * 0.06,
        0.36 - pullR * 0.22 + pullL * 0.16,
      );
      this.armLeft.position.set(
        0.44 - this.riderLean * 0.06,
        1.3 - pullL * 0.12 + pullR * 0.06,
        0.36 - pullL * 0.22 + pullR * 0.16,
      );
      this.handRightAnchor.position.set(
        -0.42 - this.riderLean * 0.06,
        1.18 - pullR * 0.14 + pullL * 0.06,
        0.84 - pullR * 0.28 + pullL * 0.18,
      );
      this.handLeftAnchor.position.set(
        0.42 - this.riderLean * 0.06,
        1.18 - pullL * 0.14 + pullR * 0.06,
        0.84 - pullL * 0.28 + pullR * 0.18,
      );

      const posAttr = this.cloakMesh.geometry.attributes.position as THREE.BufferAttribute;
      const amp = player.boosting ? 0.56 : 0.22;
      const speed = player.boosting ? 18 : 10;
      for (let i = 0; i < posAttr.count; i++) {
        const bx = this.cloakBasePos[i * 3];
        const by = this.cloakBasePos[i * 3 + 1];
        const bz = this.cloakBasePos[i * 3 + 2];
        const distBack = Math.min(1, Math.abs(bz) / 3.8);
        const wave = Math.sin(state.time * speed + bz * 1.5 + bx * 1.4) * amp * distBack;
        const lateralWhip = this.riderLean * distBack * distBack * 0.95;
        posAttr.setXYZ(i, bx + lateralWhip, by + wave, bz);
      }
      posAttr.needsUpdate = true;

      // Maker hooks anchored at ring 2 (>= 2 full rings behind the head ring)
      const hookTubeR = hookSeg.radius * 1.16;
      const hookCenterY = getDuneHeight(hookSeg.x, hookSeg.z) + hookSeg.radius * 0.24;
      const hookY = hookCenterY + hookTubeR - 0.02;
      const rightX = -Math.sin(hookSeg.angle);
      const rightZ = Math.cos(hookSeg.angle);
      const seamShift = this.riderLean * hookSeg.radius * 0.18;
      const hxR = hookSeg.x + rightX * (hookSeg.radius * 0.72 + seamShift);
      const hzR = hookSeg.z + rightZ * (hookSeg.radius * 0.72 + seamShift);
      const hxL = hookSeg.x - rightX * (hookSeg.radius * 0.72 - seamShift);
      const hzL = hookSeg.z - rightZ * (hookSeg.radius * 0.72 - seamShift);
      const hookYaw = Math.atan2(Math.cos(hookSeg.angle), Math.sin(hookSeg.angle));

      this.priedSeamMesh.position.set(hookSeg.x, hookY - 0.04, hookSeg.z);
      this.priedSeamMesh.rotation.set(0, hookYaw, 0);

      this.hookLeft.position.set(hxL, hookY - 0.08, hzL);
      this.hookLeft.rotation.set(0, hookYaw, Math.PI * 0.5);
      this.hookRight.position.set(hxR, hookY - 0.08, hzR);
      this.hookRight.rotation.set(0, hookYaw, Math.PI * 0.5);

      this.riderGroup.updateMatrixWorld(true);
      this.handRightAnchor.getWorldPosition(this.tempHandR);
      this.handLeftAnchor.getWorldPosition(this.tempHandL);

      this.updateRope(this.ropeRight, this.tempHandR, this.tempVecB.set(hxR, hookY, hzR));
      this.updateRope(this.ropeLeft, this.tempHandL, this.tempVecB.set(hxL, hookY, hzL));
    } else {
      this.riderGroup.visible = false;
      this.ropeLeft.visible = false;
      this.ropeRight.visible = false;
      this.hookLeft.visible = false;
      this.hookRight.visible = false;
      this.priedSeamMesh.visible = false;
    }

    // Spice crystals
    let spiceCount = 0;
    for (let i = 0; i < state.spiceOrbs.length && spiceCount < MAX_SPICE_INSTANCES; i++) {
      const orb = state.spiceOrbs[i];
      const ty = getDuneHeight(orb.x, orb.z);
      const bob = Math.sin(state.time * 3.6 + orb.pulsePhase) * 0.3;
      this.dummyObj.position.set(orb.x, ty + 1.1 + bob, orb.z);
      this.dummyObj.rotation.set(state.time * 0.7 + orb.pulsePhase, state.time * 1.3 + orb.pulsePhase, 0);
      this.dummyObj.scale.setScalar(orb.radius * 0.9);
      this.dummyObj.updateMatrix();
      this.spiceInstanced.setMatrixAt(spiceCount, this.dummyObj.matrix);

      if (orb.kind === 'blow') this.tempColor.setHex(0x38bdf8);
      else if (orb.kind === 'remains') this.tempColor.setHex(0xfef08a);
      else this.tempColor.setHex(orb.value >= 25 ? 0xf59e0b : 0xfbbf24);
      this.spiceInstanced.setColorAt(spiceCount, this.tempColor);
      spiceCount++;
    }
    this.spiceInstanced.count = spiceCount;
    this.spiceInstanced.instanceMatrix.needsUpdate = true;
    if (this.spiceInstanced.instanceColor) this.spiceInstanced.instanceColor.needsUpdate = true;

    // Sand-grain cascade & volumetric golden backlit dust plumes
    if (state.status !== 'PAUSED') {
      this.wakeAccum += clampedDt;
      if (this.wakeAccum >= this.profile.wakeInterval) {
        this.wakeAccum = 0;
        const cullSq = this.profile.wakeCullDistance * this.profile.wakeCullDistance;
        if (player.alive) this.spawnWake3D(player);
        for (const r of state.rivals) {
          const cdx = r.x - this.camLook.x;
          const cdz = r.z - this.camLook.z;
          if (cdx * cdx + cdz * cdz > cullSq) continue;
          if (r.headY >= SURFACE_COLLISION_Y) {
            this.spawnWake3D(r);
          } else if (r.burrowState === 'TELEGRAPH') {
            this.spawnBurst3D(r.x, r.z, 3, 0xe8b26a, 6, 10, 0.55, false);
            this.spawnPlume(r.x, getDuneHeight(r.x, r.z) + 1.6, r.z, 1.4, 4.0, 0.6, 1.1, 0xf2c683);
          } else if (r.burrowState === 'SUBMERGED' || r.burrowState === 'DIVING') {
            this.spawnSubmergedSandWake3D(r);
          }
        }
      }

      // Compact active particles to the front of the buffers → draw & upload only what's alive
      let grainCount = 0;
      for (let i = 0; i < this.grains.length; i++) {
        const p = this.grains[i];
        if (!p.active) continue;
        p.x += p.vx * clampedDt;
        p.y += p.vy * clampedDt;
        p.z += p.vz * clampedDt;
        p.vy -= 26 * clampedDt;
        p.vx *= 1 - 1.6 * clampedDt;
        p.vz *= 1 - 1.6 * clampedDt;
        p.life -= clampedDt;
        if (p.life <= 0) {
          p.active = false;
          continue;
        }
        const o = grainCount * 3;
        this.grainPositions[o] = p.x;
        this.grainPositions[o + 1] = p.y;
        this.grainPositions[o + 2] = p.z;
        this.grainColors[o] = p.color.r;
        this.grainColors[o + 1] = p.color.g;
        this.grainColors[o + 2] = p.color.b;
        grainCount++;
      }
      this.commitPoints(this.grainPoints, grainCount);

      let plumeCount = 0;
      for (let i = 0; i < this.plumes.length; i++) {
        const p = this.plumes[i];
        if (!p.active) continue;
        p.x += (p.vx + 2.8) * clampedDt;
        p.y += p.vy * clampedDt;
        p.z += (p.vz + 1.1) * clampedDt;
        p.vx *= 1 - 1.4 * clampedDt;
        p.vy *= 1 - 1.2 * clampedDt;
        p.vz *= 1 - 1.4 * clampedDt;
        p.life -= clampedDt;
        if (p.life <= 0) {
          p.active = false;
          continue;
        }
        const fade = Math.min(1, (p.life / p.maxLife) * 1.4);
        const o = plumeCount * 3;
        this.plumePositions[o] = p.x;
        this.plumePositions[o + 1] = p.y;
        this.plumePositions[o + 2] = p.z;
        this.plumeColors[o] = p.color.r * fade;
        this.plumeColors[o + 1] = p.color.g * fade;
        this.plumeColors[o + 2] = p.color.b * fade;
        plumeCount++;
      }
      this.commitPoints(this.plumePoints, plumeCount);
    }

    this.shake = Math.max(0, this.shake - 5.5 * clampedDt);
    const groundY = getDuneHeight(player.x, player.z);
    const lookAhead = state.status === 'TITLE' ? 4 : player.boosting ? 11 : 7;
    const targetLookX = player.x + Math.cos(player.angle) * lookAhead;
    const targetLookZ = player.z + Math.sin(player.angle) * lookAhead;

    this.currentZoom += (this.targetZoom - this.currentZoom) * (1 - Math.exp(-7.5 * clampedDt));
    const portraitScale = compute3DPortraitZoomScale(this.width, this.height);
    const effectiveZoom = this.currentZoom * portraitScale;
    const camHeight = (state.status === 'TITLE' ? 34 : player.boosting ? 45 : 40) * effectiveZoom;
    const camBackZ = (state.status === 'TITLE' ? 34 : player.boosting ? 39 : 33) * effectiveZoom;
    (this.scene.fog as THREE.FogExp2).density = 0.0042 / Math.sqrt(effectiveZoom);
    const orbitX = state.status === 'TITLE' ? Math.sin(state.time * 0.16) * 24 : 0;

    const desiredCamX = targetLookX + orbitX;
    const desiredCamY = groundY + camHeight;
    const desiredCamZ = targetLookZ + camBackZ;

    if (!this.camInitialized) {
      this.camPos.set(desiredCamX, desiredCamY, desiredCamZ);
      this.camLook.set(targetLookX, groundY, targetLookZ);
      this.camInitialized = true;
    } else {
      const k = 1 - Math.exp(-5.0 * clampedDt);
      this.camPos.x += (desiredCamX - this.camPos.x) * k;
      this.camPos.y += (desiredCamY - this.camPos.y) * k;
      this.camPos.z += (desiredCamZ - this.camPos.z) * k;

      this.camLook.x += (targetLookX - this.camLook.x) * k;
      this.camLook.y += (groundY - this.camLook.y) * k;
      this.camLook.z += (targetLookZ - this.camLook.z) * k;
    }

    this.sunLight.position.set(this.camLook.x - 70, 78, this.camLook.z - 58);
    this.sunLight.target.position.set(this.camLook.x, groundY, this.camLook.z);

    if (state.status !== 'PAUSED') {
      const windX = 7.5 * clampedDt;
      const windZ = 2.8 * clampedDt;
      const halfXZ = AMBIENT_BOX_XZ * 0.5;
      const dustCount = this.profile.ambientDustCount;
      for (let i = 0; i < dustCount; i++) {
        let dx = this.dustPositions[i * 3] + windX;
        let dz = this.dustPositions[i * 3 + 2] + windZ;
        if (dx - this.camLook.x > halfXZ) dx -= AMBIENT_BOX_XZ;
        else if (dx - this.camLook.x < -halfXZ) dx += AMBIENT_BOX_XZ;
        if (dz - this.camLook.z > halfXZ) dz -= AMBIENT_BOX_XZ;
        else if (dz - this.camLook.z < -halfXZ) dz += AMBIENT_BOX_XZ;
        this.dustPositions[i * 3] = dx;
        this.dustPositions[i * 3 + 2] = dz;
      }
      this.ambientDust.geometry.attributes.position.needsUpdate = true;
    }

    const targetFov = compute3DTargetFov(this.width, this.height, player.boosting);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-4.0 * clampedDt));
      this.camera.updateProjectionMatrix();
    }

    const sx = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    const sy = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    this.camera.lookAt(this.camLook);

    this.renderer.render(this.scene, this.camera);
  }

  private spawnWake3D(worm: Worm): void {
    const side = Math.random() < 0.5 ? 1 : -1;
    const perp = worm.angle + side * Math.PI * 0.5;
    const backX = -Math.cos(worm.angle);
    const backZ = -Math.sin(worm.angle);
    const wx = worm.x + Math.cos(perp) * worm.radius * 1.15;
    const wz = worm.z + Math.sin(perp) * worm.radius * 1.15;
    const wy = getDuneHeight(wx, wz) + 0.4;
    const latSpd = worm.boosting ? 10.5 : 6.0;
    this.spawnGrain(
      wx,
      wy,
      wz,
      Math.cos(perp) * latSpd + backX * 3.8,
      worm.boosting ? 8.2 : 4.5,
      Math.sin(perp) * latSpd + backZ * 3.8,
      0.48,
      worm.boosting ? 0xfbe0ae : 0xe0aa6b,
    );
    this.spawnPlume(
      wx + backX * 1.8,
      wy + 1.1,
      wz + backZ * 1.8,
      Math.cos(perp) * (worm.boosting ? 4.8 : 2.6) + backX * 2.0,
      worm.boosting ? 3.8 : 2.0,
      Math.sin(perp) * (worm.boosting ? 4.8 : 2.6) + backZ * 2.0,
      worm.boosting ? 1.2 : 0.95,
      0xf6ce8d,
    );
  }

  private spawnSubmergedSandWake3D(worm: Worm): void {
    const side = Math.random() < 0.5 ? 1 : -1;
    const perp = worm.angle + side * Math.PI * 0.5;
    const wx = worm.x + Math.cos(perp) * worm.radius * 0.9;
    const wz = worm.z + Math.sin(perp) * worm.radius * 0.9;
    const wy = getDuneHeight(wx, wz) + 0.35;
    this.spawnGrain(
      wx,
      wy,
      wz,
      Math.cos(perp) * 4.2 - Math.cos(worm.angle) * 2.4,
      3.5,
      Math.sin(perp) * 4.2 - Math.sin(worm.angle) * 2.4,
      0.44,
      0xdca462,
    );
    this.spawnPlume(
      worm.x - Math.cos(worm.angle) * 1.5,
      wy + 0.9,
      worm.z - Math.sin(worm.angle) * 1.5,
      Math.cos(perp) * 1.8,
      1.7,
      Math.sin(perp) * 1.8,
      1.0,
      0xebb972,
    );
  }

  private updateRope(mesh: THREE.Mesh, start: THREE.Vector3, end: THREE.Vector3): void {
    const dist = start.distanceTo(end);
    mesh.position.copy(start).add(end).multiplyScalar(0.5);
    mesh.scale.set(1, dist, 1);
    this.tempDir.subVectors(end, start).normalize();
    mesh.quaternion.setFromUnitVectors(this.tempUp, this.tempDir);
  }

  public screenToWorldDirection(
    clientX: number,
    clientY: number,
    state: GameState,
  ): { dx: number; dz: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;

    this.groundPlane.constant = -getDuneHeight(state.player.x, state.player.z);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.groundPlane, this.rayHit);
    if (!hit) return null;

    const dx = hit.x - state.player.x;
    const dz = hit.z - state.player.z;
    if (dx * dx + dz * dz < 1.5) return null;
    return { dx, dz };
  }

  public dispose(): void {
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
