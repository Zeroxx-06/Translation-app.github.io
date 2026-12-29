import type { CSSProperties } from 'react';
import { ATTACHED_STUDIO_LOGO } from '../data/catalog';
import type { WatermarkBlendMode, WatermarkSettings } from '../types/studio';

export const STUDIO_PRESET_CLEAN_URL = '/api/media/logo/forever_studio_preset_clean.png';

export function getWatermarkBlendCss(mode: WatermarkBlendMode | undefined): CSSProperties['mixBlendMode'] {
  if (!mode || mode === 'normal') return 'normal';
  if (mode === 'softlight') return 'soft-light';
  return mode;
}

export function getWatermarkFilterCss(watermark: WatermarkSettings, includeShadow = false): string {
  const parts: string[] = [];
  const contrast = watermark.contrast ?? 1.0;
  const brightness = watermark.brightness ?? 1.0;
  if (Math.abs(contrast - 1) > 0.01) parts.push(`contrast(${contrast.toFixed(2)})`);
  if (Math.abs(brightness - 1) > 0.01) parts.push(`brightness(${brightness.toFixed(2)})`);
  if (includeShadow && watermark.shadowEnabled) parts.push('drop-shadow(0px 2px 4px rgba(0,0,0,0.65))');
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export function ForeverWordmark({ className = '' }: { className?: string }) {
  return (
    <span
      className={`font-display font-extrabold tracking-[0.14em] text-white select-none whitespace-nowrap shrink-0 ${className}`}
    >
      FOREVER
    </span>
  );
}

export function ActiveLogoGraphic({
  watermark,
  className = '',
  applyEffects = false,
}: {
  watermark: WatermarkSettings;
  className?: string;
  applyEffects?: boolean;
}) {
  const useCleaned = watermark.removeBackground !== false;
  const imgStyle: CSSProperties | undefined = applyEffects
    ? {
        filter: getWatermarkFilterCss(watermark, false),
      }
    : undefined;

  if (watermark.logoMode === 'uploaded' && (watermark.processedLogoUrl || watermark.logoUrl)) {
    const src = useCleaned && watermark.processedLogoUrl ? watermark.processedLogoUrl : watermark.logoUrl!;
    return (
      <img
        src={src}
        alt="FOREVER watermark logo"
        referrerPolicy="no-referrer"
        style={imgStyle}
        className={`w-full h-full object-contain ${className}`}
      />
    );
  }
  if (watermark.logoMode === 'studio_preset') {
    const src = useCleaned
      ? (watermark.processedLogoUrl || STUDIO_PRESET_CLEAN_URL)
      : ATTACHED_STUDIO_LOGO.url;
    return (
      <img
        src={src}
        alt="Studio graphic watermark"
        referrerPolicy="no-referrer"
        style={imgStyle}
        className={`w-full h-full object-contain ${className}`}
        onError={(e) => {
          if (e.currentTarget.src.includes('forever_studio_preset_clean.png')) {
            e.currentTarget.src = ATTACHED_STUDIO_LOGO.url;
          }
        }}
      />
    );
  }
  return (
    <svg
      viewBox="0 0 960 220"
      style={imgStyle}
      className={`w-full h-full ${className}`}
      role="img"
      aria-label="FOREVER logo"
    >
      <text
        x="480"
        y="158"
        textAnchor="middle"
        fill="#FFFFFF"
        fontFamily="'Plus Jakarta Sans', 'DejaVu Sans', sans-serif"
        fontWeight="800"
        fontSize="148"
        letterSpacing="18"
      >
        FOREVER
      </text>
    </svg>
  );
}
