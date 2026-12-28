import { describe, expect, it } from 'vitest';
import { getRender3DProfile, isAppleMobile, isLowPowerDevice, type DeviceTraits } from '../mobile.ts';

const desktop: DeviceTraits = {
  coarsePointer: false,
  maxTouchPoints: 0,
  minScreenSide: 1080,
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0',
  platform: 'Win32',
};

const iPhone: DeviceTraits = {
  coarsePointer: true,
  maxTouchPoints: 5,
  minScreenSide: 390,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile Safari/604.1',
  platform: 'iPhone',
};

const iPadDesktopUA: DeviceTraits = {
  coarsePointer: true,
  maxTouchPoints: 5,
  minScreenSide: 1024,
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15',
  platform: 'MacIntel',
};

const macBook: DeviceTraits = { ...iPadDesktopUA, coarsePointer: false, maxTouchPoints: 0, minScreenSide: 900 };

const androidPhone: DeviceTraits = {
  coarsePointer: true,
  maxTouchPoints: 5,
  minScreenSide: 412,
  userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131.0 Mobile Safari/537.36',
  platform: 'Linux armv8l',
};

describe('device render profile', () => {
  it('detects iPhone and iPadOS (desktop-class UA) as Apple mobile, but not a Mac', () => {
    expect(isAppleMobile(iPhone)).toBe(true);
    expect(isAppleMobile(iPadDesktopUA)).toBe(true);
    expect(isAppleMobile(macBook)).toBe(false);
    expect(isAppleMobile(desktop)).toBe(false);
  });

  it('uses the low-power profile on phones and all iOS devices, high profile on desktops', () => {
    expect(isLowPowerDevice(iPhone)).toBe(true);
    expect(isLowPowerDevice(iPadDesktopUA)).toBe(true);
    expect(isLowPowerDevice(androidPhone)).toBe(true);
    expect(isLowPowerDevice(desktop)).toBe(false);
    expect(isLowPowerDevice(macBook)).toBe(false);
  });

  it('keeps desktop visuals identical to the original high-quality settings', () => {
    const hi = getRender3DProfile(false);
    expect(hi.antialias).toBe(true);
    expect(hi.maxPixelRatio).toBe(2);
    expect(hi.shadowMapSize).toBe(2048);
    expect(hi.softShadows).toBe(true);
    expect(hi.pbrMaterials).toBe(true);
    expect(hi.radialSegments).toBe(22);
    expect(hi.maxGrains).toBe(800);
    expect(hi.maxPlumes).toBe(420);
    expect(hi.wakeCullDistance).toBe(Infinity);
  });

  it('low-power profile reduces fill-rate, shader and particle cost', () => {
    const hi = getRender3DProfile(false);
    const lo = getRender3DProfile(true);
    expect(lo.antialias).toBe(false);
    expect(lo.maxPixelRatio).toBeLessThanOrEqual(1.25);
    expect(lo.softShadows).toBe(false);
    expect(lo.pbrMaterials).toBe(false);
    expect(lo.riderShadows).toBe(false);
    expect(lo.shadowMapSize).toBeLessThan(hi.shadowMapSize);
    expect(lo.radialSegments).toBeLessThan(hi.radialSegments);
    expect(lo.terrainSegments).toBeLessThan(hi.terrainSegments);
    expect(lo.maxGrains).toBeLessThan(hi.maxGrains);
    expect(lo.maxPlumes).toBeLessThan(hi.maxPlumes);
    expect(lo.ambientDustCount).toBeLessThan(hi.ambientDustCount);
    expect(lo.wakeInterval).toBeGreaterThan(hi.wakeInterval);
    expect(lo.moundStride).toBeGreaterThan(1);
  });
});
