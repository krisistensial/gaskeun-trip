/**
 * Pure geometry helpers for Auvalys / iOS 26 style horizontal finger-scrubbing
 * on the 5-tab Liquid Glass dock.
 */

export function clampTabIndex(index: number, count: number): number {
  if (!Number.isFinite(index) || count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, Math.floor(index)));
}

/**
 * Maps a horizontal pointer coordinate inside the dock nav bar to a tab index [0..count-1].
 */
export function hitTestDockTabIndex(
  clientX: number,
  rectLeft: number,
  rectWidth: number,
  count: number,
): number {
  if (count <= 0 || !Number.isFinite(rectWidth) || rectWidth <= 0) return 0;
  const ratio = (clientX - rectLeft) / rectWidth;
  return clampTabIndex(Math.floor(ratio * count), count);
}
