export const TOUCH_JOYSTICK_DEADZONE = 5;

export interface DeviceTraits {
  coarsePointer: boolean;
  maxTouchPoints: number;
  minScreenSide: number;
  userAgent: string;
  platform: string;
}

/** True for iPhone / iPod / iPad (including iPadOS reporting itself as desktop Mac). */
export function isAppleMobile(t: DeviceTraits): boolean {
  if (/iPhone|iPad|iPod/i.test(t.userAgent)) return true;
  return t.platform === 'MacIntel' && t.maxTouchPoints > 1;
}

/**
 * Low-power 3D profile: phones / small touch devices and every iOS/iPadOS WebKit device
 * (WebKit's ANGLE-on-Metal WebGL path has high per-draw-call and fill-rate cost).
 */
export function isLowPowerDevice(t: DeviceTraits): boolean {
  const touch = t.coarsePointer || t.maxTouchPoints > 0;
  if (touch && t.minScreenSide <= 900) return true;
  return isAppleMobile(t);
}

export function readDeviceTraits(): DeviceTraits {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { coarsePointer: false, maxTouchPoints: 0, minScreenSide: 1080, userAgent: '', platform: '' };
  }
  return {
    coarsePointer: !!window.matchMedia?.('(pointer: coarse)').matches,
    maxTouchPoints: navigator.maxTouchPoints || 0,
    minScreenSide: Math.min(window.screen?.width || 1080, window.screen?.height || 1080),
    userAgent: navigator.userAgent || '',
    platform: navigator.platform || '',
  };
}

export interface Render3DProfile {
  lowPower: boolean;
  antialias: boolean;
  maxPixelRatio: number;
  shadowMapSize: number;
  shadowFrustum: number;
  softShadows: boolean;
  pbrMaterials: boolean;
  textureSize: number;
  terrainSegments: number;
  radialSegments: number;
  maxGrains: number;
  maxPlumes: number;
  plumeSize: number;
  burstPlumeCap: number;
  ambientDustCount: number;
  wakeInterval: number;
  furrowInterval: number;
  moundStride: number;
  riderShadows: boolean;
  wakeCullDistance: number;
}

export function getRender3DProfile(lowPower: boolean): Render3DProfile {
  if (!lowPower) {
    return {
      lowPower: false,
      antialias: true,
      maxPixelRatio: 2,
      shadowMapSize: 2048,
      shadowFrustum: 124,
      softShadows: true,
      pbrMaterials: true,
      textureSize: 512,
      terrainSegments: 128,
      radialSegments: 22,
      maxGrains: 800,
      maxPlumes: 420,
      plumeSize: 16.5,
      burstPlumeCap: 18,
      ambientDustCount: 220,
      wakeInterval: 0.036,
      furrowInterval: 0.04,
      moundStride: 1,
      riderShadows: true,
      wakeCullDistance: Infinity,
    };
  }
  return {
    lowPower: true,
    antialias: false,
    maxPixelRatio: 1.25,
    shadowMapSize: 1024,
    shadowFrustum: 88,
    softShadows: false,
    pbrMaterials: false,
    textureSize: 256,
    terrainSegments: 64,
    radialSegments: 14,
    maxGrains: 320,
    maxPlumes: 110,
    plumeSize: 13,
    burstPlumeCap: 8,
    ambientDustCount: 70,
    wakeInterval: 0.06,
    furrowInterval: 0.07,
    moundStride: 2,
    riderShadows: false,
    wakeCullDistance: 120,
  };
}
export const TOUCH_JOYSTICK_MAX_RADIUS = 58;

export function compute2DBaseZoom(width: number, height: number): number {
  const responsiveBase = Math.min(width, height) / 92;
  return Math.max(3.6, Math.min(11.0, responsiveBase));
}

export function compute3DPortraitZoomScale(width: number, height: number): number {
  if (width >= height || height <= 0) return 1.0;
  const aspect = Math.max(0.35, width / height);
  return Math.min(1.5, 1 / Math.pow(aspect, 0.44));
}

export function compute3DTargetFov(width: number, height: number, boosting: boolean): number {
  const aspect = height > 0 ? width / height : 1;
  const portraitBoost = aspect < 1 ? Math.min(7, (1 - aspect) * 12) : 0;
  return 48 + portraitBoost + (boosting ? 6 : 0);
}

export function computePinchZoomDelta(prevDist: number, currDist: number): number {
  if (prevDist <= 10 || currDist <= 10) return 0;
  const raw = (prevDist / currDist - 1) * 1.15;
  return Math.max(-0.18, Math.min(0.18, raw));
}

export function stepFloatingJoystick(
  originX: number,
  originY: number,
  currX: number,
  currY: number,
  maxRadius = TOUCH_JOYSTICK_MAX_RADIUS,
): { originX: number; originY: number; dx: number; dz: number; active: boolean } {
  let ox = originX;
  let oy = originY;
  let dx = currX - ox;
  let dz = currY - oy;
  const distSq = dx * dx + dz * dz;
  if (distSq > maxRadius * maxRadius) {
    const dist = Math.sqrt(distSq);
    ox = currX - (dx / dist) * maxRadius;
    oy = currY - (dz / dist) * maxRadius;
    dx = currX - ox;
    dz = currY - oy;
  }
  return {
    originX: ox,
    originY: oy,
    dx,
    dz,
    active: dx * dx + dz * dz > TOUCH_JOYSTICK_DEADZONE * TOUCH_JOYSTICK_DEADZONE,
  };
}
