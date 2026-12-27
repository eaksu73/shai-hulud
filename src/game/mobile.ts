export const TOUCH_JOYSTICK_DEADZONE = 8;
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
