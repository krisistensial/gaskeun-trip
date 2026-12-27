import { type CSSProperties, type ReactNode } from 'react';
import type { GlassQuality } from 'quick-liquid';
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
  chromaticAberration?: number;
  blurAmount?: number;
  /** Saturation multiplier or percentage (accepts e.g. 2.1 or 210) */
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
 * Clean Translucent Blur Surface:
 * Pure GPU backdrop blur + rich saturation without optical SVG refraction,
 * rim glare rings, or milky frosted fog.
 */
export function LiquidGlassSurface({
  children,
  cornerRadius = 999,
  blurAmount = 18,
  saturation = 210,
  tintOpacity = 0.06,
  className = '',
  fallbackClassName = '',
  style,
}: LiquidGlassSurfaceProps) {
  const satPct = Math.round(normalizeSaturationRatio(saturation) * 100);
  const topAlpha = Math.min(0.3, Math.max(0.02, tintOpacity * 1.6));
  const midAlpha = Math.min(0.18, Math.max(0.01, tintOpacity * 0.55));
  const botAlpha = Math.min(0.24, Math.max(0.02, tintOpacity * 1.1));

  return (
    <div
      className={`gk-blur-surface ${className} ${fallbackClassName}`.trim()}
      style={{
        borderRadius: `${cornerRadius}px`,
        background: `linear-gradient(162deg, rgba(255,255,255,${topAlpha.toFixed(3)}) 0%, rgba(255,255,255,${midAlpha.toFixed(3)}) 55%, rgba(255,255,255,${botAlpha.toFixed(3)}) 100%)`,
        backdropFilter: `blur(${blurAmount}px) saturate(${satPct}%)`,
        WebkitBackdropFilter: `blur(${blurAmount}px) saturate(${satPct}%)`,
        ...style,
      }}
    >
      {children}
    </div>
  );
}
