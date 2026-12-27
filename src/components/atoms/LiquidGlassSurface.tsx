import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { LiquidGlass } from 'quick-liquid/react';
import type { GlassQuality, LiquidGlassConfig } from 'quick-liquid';
import './LiquidGlassSurface.css';

export function canUseSvgLiquidGlass(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion) return false;

  const ua = navigator.userAgent || '';
  const isChromiumBlink =
    /(Chrome|Chromium|Edg\/)/i.test(ua) && !/(CriOS|FxiOS|OPiOS)/i.test(ua);
  return isChromiumBlink;
}

export function sanitizeSvgFilterId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `gk-lens-${cleaned || 'glass'}`;
}

/**
 * Generates an RGBA optical displacement map (data URL) for `<feDisplacementMap>`
 * when callers need a standalone lightweight lens map outside `quick-liquid`.
 */
export function buildConvexLensMapDataUrl(
  width: number,
  height: number,
  cornerRadius: number,
  bezelWidth = 9,
): string {
  if (typeof document === 'undefined') return '';
  const w = Math.max(16, Math.round(width));
  const h = Math.max(16, Math.round(height));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(w, h);
  const data = img.data;
  const halfW = w / 2;
  const halfH = h / 2;
  const r = Math.min(cornerRadius, halfW, halfH);
  const bx = Math.max(0, halfW - r);
  const by = Math.max(0, halfH - r);
  const bezel = Math.max(5, Math.min(bezelWidth, Math.min(halfW, halfH) * 0.36));

  for (let y = 0; y < h; y++) {
    const py = y + 0.5 - halfH;
    const ay = Math.abs(py);
    const qy = Math.max(0, ay - by);

    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - halfW;
      const ax = Math.abs(px);
      const qx = Math.max(0, ax - bx);

      let sdf: number;
      let nx = 0;
      let ny = 0;

      if (qx > 0 || qy > 0) {
        const len = Math.hypot(qx, qy) || 1;
        sdf = len - r;
        nx = (px >= 0 ? 1 : -1) * (qx / len);
        ny = (py >= 0 ? 1 : -1) * (qy / len);
      } else {
        const dxEdge = ax - bx;
        const dyEdge = ay - by;
        if (dxEdge > dyEdge) {
          sdf = dxEdge - r;
          nx = px >= 0 ? 1 : -1;
        } else {
          sdf = dyEdge - r;
          ny = py >= 0 ? 1 : -1;
        }
      }

      const distInside = Math.max(0, -sdf);
      let dx = 0;
      let dy = 0;
      if (distInside < bezel) {
        const t = 1 - distInside / bezel;
        const bend = t * t;
        dx = -nx * bend;
        dy = -ny * bend;
      }

      const idx = (y * w + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(128 + dx * 126)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + dy * 126)));
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  try {
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

export interface LiquidGlassSurfaceProps {
  children: ReactNode;
  cornerRadius?: number;
  displacementScale?: number;
  bezelWidth?: number;
  thickness?: number;
  magnification?: number;
  /** Chromatic edge dispersion intensity (0..1, e.g. 0.16 for subtle prismatic bezel rim) */
  chromaticAberration?: number;
  blurAmount?: number;
  /** Saturation multiplier or percentage (accepts e.g. 1.85 or 185) */
  saturation?: number;
  tintOpacity?: number;
  edgeHighlight?: number;
  specularStrength?: number;
  fresnelPower?: number;
  elevation?: number;
  appearance?: 'light' | 'dark' | 'auto';
  quality?: GlassQuality;
  liquidPress?: boolean | { scale?: number; squish?: number };
  hoverLighting?: boolean;
  cursorTracking?: boolean;
  className?: string;
  fallbackClassName?: string;
  style?: CSSProperties;
}

export function normalizeSaturationRatio(saturation = 180): number {
  if (!Number.isFinite(saturation) || saturation <= 0) return 1.5;
  return saturation > 4 ? saturation / 100 : saturation;
}

/**
 * High-optics Liquid Glass Surface powered by `quick-liquid`:
 * - Vector Snell's Law refraction & curved bezel LUT
 * - Delicate RGB edge dispersion at the curved rim
 * - Conic Fresnel specular catchlight tuned for GASKEUN!'s bright Matcha canvas
 * - Keeps host element free of `backdrop-filter` / opaque fills so inner `.ql-lens`
 *   samples and bends the live page backdrop without Chromium compositor blocking
 */
export function LiquidGlassSurface({
  children,
  cornerRadius = 30,
  displacementScale = 28,
  bezelWidth = 24,
  thickness = 24,
  magnification = 1.04,
  chromaticAberration = 0.16,
  blurAmount = 2,
  saturation = 185,
  tintOpacity = 0.1,
  edgeHighlight = 0.95,
  specularStrength = 0.38,
  fresnelPower = 2.0,
  elevation = 1.15,
  appearance = 'light',
  quality = 'high',
  liquidPress,
  hoverLighting = false,
  cursorTracking = false,
  className = '',
  fallbackClassName = '',
  style,
}: LiquidGlassSurfaceProps) {
  const canUseRuntimeGlass =
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    !(
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );

  const glassConfig = useMemo<Partial<LiquidGlassConfig>>(
    () => ({
      material: 'clear',
      appearance,
      borderRadius: cornerRadius,
      blur: blurAmount,
      saturation: normalizeSaturationRatio(saturation),
      tint: '250, 253, 251',
      tintOpacity,
      backdropLuminance: appearance === 'dark' ? 0.18 : 0.72,
      refractionStrength: displacementScale,
      bezelWidth,
      thickness,
      magnification,
      ior: 1.52,
      chromaticAberration,
      dispersionMode: chromaticAberration > 0 ? 'exact' : 'auto',
      lightAngle: -38,
      edgeHighlight,
      specularStrength,
      fresnelPower,
      elevation,
      quality,
      hoverLighting,
      cursorTracking,
      refractionMode: canUseSvgLiquidGlass() ? 'auto' : 'css',
      respectPreferences: true,
    }),
    [
      appearance,
      bezelWidth,
      blurAmount,
      chromaticAberration,
      cornerRadius,
      cursorTracking,
      displacementScale,
      edgeHighlight,
      elevation,
      fresnelPower,
      hoverLighting,
      magnification,
      quality,
      saturation,
      specularStrength,
      thickness,
      tintOpacity,
    ],
  );

  if (!canUseRuntimeGlass) {
    return (
      <div className={fallbackClassName} style={{ width: '100%', height: '100%', ...style }}>
        {children}
      </div>
    );
  }

  // IMPORTANT: Never merge `fallbackClassName` onto the `<LiquidGlass>` host!
  // Fallback CSS classes set `backdrop-filter: blur(...)` on the outer host, which
  // blocks Chromium from compositing `.ql-lens`'s inner `backdrop-filter: url(#...)`.
  return (
    <LiquidGlass
      className={`gk-lens-host ${className}`.trim()}
      config={glassConfig}
      liquidPress={liquidPress}
      style={style}
    >
      {children}
    </LiquidGlass>
  );
}
