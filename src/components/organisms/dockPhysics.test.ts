import { describe, expect, it } from 'vitest';
import { clampTabIndex, hitTestDockTabIndex } from './dockPhysics';

describe('dockPhysics (Auvalys / quickLiquid horizontal tab scrubbing)', () => {
  it('maps pointer X coordinates cleanly across all 5 dock tabs and clamps out-of-bounds edges', () => {
    const left = 20;
    const width = 300; // 60px per slot across 5 tabs
    expect(hitTestDockTabIndex(0, left, width, 5)).toBe(0);
    expect(hitTestDockTabIndex(25, left, width, 5)).toBe(0); // Home
    expect(hitTestDockTabIndex(95, left, width, 5)).toBe(1); // Plan
    expect(hitTestDockTabIndex(165, left, width, 5)).toBe(2); // Wallet
    expect(hitTestDockTabIndex(215, left, width, 5)).toBe(3); // Album
    expect(hitTestDockTabIndex(290, left, width, 5)).toBe(4); // Prep
    expect(hitTestDockTabIndex(999, left, width, 5)).toBe(4);
  });

  it('handles zero-width or invalid numbers gracefully', () => {
    expect(hitTestDockTabIndex(100, 0, 0, 5)).toBe(0);
    expect(clampTabIndex(Number.NaN, 5)).toBe(0);
    expect(clampTabIndex(-3, 5)).toBe(0);
    expect(clampTabIndex(12, 5)).toBe(4);
  });
});
