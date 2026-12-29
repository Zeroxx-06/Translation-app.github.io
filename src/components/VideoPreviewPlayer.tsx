import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Maximize2,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ActiveLogoGraphic, getWatermarkBlendCss, getWatermarkFilterCss } from './LogoMark';
import { calculateWatermarkGeometry, formatTimecode } from '../utils/studioMath';
import type {
  SubtitleStyle,
  TranscriptSegment,
  WatermarkSettings,
} from '../types/studio';

interface VideoPreviewPlayerProps {
  src: string;
  poster?: string;
  videoWidth: number;
  videoHeight: number;
  durationSec: number;
  segments?: TranscriptSegment[];
  activeSubtitleLangText?: Record<string, string>;
  subtitleStyle?: SubtitleStyle;
  showSubtitles?: boolean;
  watermark: WatermarkSettings;
  showGuides?: boolean;
  aspectOverride?: 'auto' | '16/9' | '9/16' | '1/1' | '4/3';
  onTimeUpdate?: (sec: number) => void;
}

export function VideoPreviewPlayer({
  src,
  poster,
  videoWidth,
  videoHeight,
  durationSec,
  segments = [],
  activeSubtitleLangText,
  subtitleStyle,
  showSubtitles = true,
  watermark,
  showGuides = false,
  aspectOverride = 'auto',
  onTimeUpdate,
}: VideoPreviewPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [realDuration, setRealDuration] = useState(durationSec || 12);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [useTranslatedText, setUseTranslatedText] = useState(true);

  useEffect(() => {
    setRealDuration(durationSec || 12);
  }, [durationSec]);

  const frameDims = useMemo(() => {
    if (aspectOverride === '9/16') return { w: 1080, h: 1920, ratio: '9 / 16' };
    if (aspectOverride === '1/1') return { w: 1080, h: 1080, ratio: '1 / 1' };
    if (aspectOverride === '4/3') return { w: 1440, h: 1080, ratio: '4 / 3' };
    if (aspectOverride === '16/9') return { w: 1920, h: 1080, ratio: '16 / 9' };
    const w = Math.max(1, videoWidth || 1280);
    const h = Math.max(1, videoHeight || 720);
    return { w, h, ratio: `${w} / ${h}` };
  }, [aspectOverride, videoWidth, videoHeight]);

  const wmGeo = useMemo(
    () =>
      calculateWatermarkGeometry({
        frameWidth: frameDims.w,
        frameHeight: frameDims.h,
        logoNaturalWidth: watermark.logoWidth || 960,
        logoNaturalHeight: watermark.logoHeight || 220,
        widthPercent: watermark.widthPercent,
        marginInchesRef: watermark.marginInchesRef,
        positionPreset: watermark.positionPreset,
        customXPercent: watermark.customXPercent,
        customYPercent: watermark.customYPercent,
        marginTopInches: watermark.marginTopInches,
        marginRightInches: watermark.marginRightInches,
        marginBottomInches: watermark.marginBottomInches,
        marginLeftInches: watermark.marginLeftInches,
        lockAspectRatio: watermark.lockAspectRatio,
        heightPercentOverride: watermark.heightPercentOverride,
        autoScale: watermark.autoScale,
        minDimensionPx: watermark.minDimensionPx,
        maxDimensionPx: watermark.maxDimensionPx,
      }),
    [frameDims.w, frameDims.h, watermark]
  );

  const activeSegment = useMemo(
    () => segments.find((s) => currentTime >= s.startSec && currentTime <= s.endSec) || null,
    [segments, currentTime]
  );

  const subtitleText = activeSegment
    ? useTranslatedText
      ? activeSubtitleLangText?.[activeSegment.id] || activeSegment.translatedText || activeSegment.sourceText
      : activeSegment.sourceText
    : '';

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {});
      setPlaying(true);
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const handleSeek = (val: number) => {
    const el = videoRef.current;
    setCurrentTime(val);
    onTimeUpdate?.(val);
    if (el) el.currentTime = val;
  };

  const handleFullscreen = () => {
    const el = frameRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void el.requestFullscreen?.();
    }
  };

  const wmLeftPct = (wmGeo.xPx / frameDims.w) * 100;
  const wmTopPct = (wmGeo.yPx / frameDims.h) * 100;
  const wmWidthPct = (wmGeo.logoWidthPx / frameDims.w) * 100;
  const wmHeightPct = (wmGeo.logoHeightPx / frameDims.h) * 100;
  const guideTopPct = (wmGeo.insetTopPx / frameDims.h) * 100;
  const guideRightPct = (wmGeo.insetRightPx / frameDims.w) * 100;
  const guideLeftPct = (wmGeo.insetLeftPx / frameDims.w) * 100;
  const guideBottomPct = (wmGeo.insetBottomPx / frameDims.h) * 100;

  const wmPosition = watermark.positionPreset || 'top-right';
  const wmVisibleAtTime =
    watermark.enabled &&
    (watermark.timingMode !== 'range' ||
      (currentTime >= (watermark.startSec ?? 0) &&
        currentTime <= (watermark.endSec ?? realDuration)));

  const buildWatermarkFilter = () => {
    const parts: string[] = [];
    const base = getWatermarkFilterCss(watermark, false);
    if (base !== 'none') parts.push(base);
    if (watermark.outlineEnabled && (watermark.outlineWidthPx ?? 2) > 0) {
      const ow = Math.min(6, Math.max(1, watermark.outlineWidthPx ?? 2));
      const oc = watermark.outlineColor || '#000000';
      parts.push(`drop-shadow(0 0 ${ow}px ${oc})`);
    }
    if (watermark.shadowEnabled) {
      const sop = watermark.shadowOpacity ?? 0.45;
      parts.push(`drop-shadow(0px 3px 6px rgba(0,0,0,${sop.toFixed(2)}))`);
    }
    return parts.length > 0 ? parts.join(' ') : 'none';
  };

  const hexToRgba = (hex: string, alpha: number) => {
    const clean = hex.replace('#', '').padEnd(6, '0').slice(0, 6);
    const r = parseInt(clean.slice(0, 2), 16) || 0;
    const g = parseInt(clean.slice(2, 4), 16) || 0;
    const b = parseInt(clean.slice(4, 6), 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha))})`;
  };

  const subPosClass =
    subtitleStyle?.position === 'top'
      ? 'top-[8%]'
      : subtitleStyle?.position === 'center'
        ? 'top-1/2 -translate-y-1/2'
        : 'bottom-[8%]';

  const subAlignClass =
    subtitleStyle?.alignment === 'left'
      ? 'text-left'
      : subtitleStyle?.alignment === 'right'
        ? 'text-right'
        : 'text-center';

  // Build deterministic visual waveform bars from segment density
  const waveBars = useMemo(() => {
    return Array.from({ length: 64 }, (_, i) => {
      const t = (i / 64) * realDuration;
      const active = segments.some((s) => t >= s.startSec && t <= s.endSec);
      const base = Math.abs(Math.sin(i * 0.72) * 0.55 + Math.cos(i * 1.45) * 0.3);
      return Math.round((active ? 35 + base * 65 : 12 + base * 22));
    });
  }, [realDuration, segments]);

  return (
    <div className="panel-hairline rounded-xl overflow-hidden">
      {/* Actual video frame — watermark & subtitles positioned relative to THIS frame */}
      <div className="bg-[#05070B] flex items-center justify-center p-2 sm:p-4">
        <div
          ref={frameRef}
          className="relative w-full max-h-[480px] bg-black overflow-hidden rounded-md mx-auto"
          style={{
            aspectRatio: frameDims.ratio,
            maxWidth: aspectOverride === '9/16' ? '270px' : aspectOverride === '1/1' ? '420px' : '100%',
            isolation: 'isolate',
          }}
        >
          <video
            ref={videoRef}
            src={src}
            poster={poster}
            className="w-full h-full object-contain bg-black"
            muted={muted}
            playsInline
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setRealDuration(d);
            }}
            onTimeUpdate={(e) => {
              const t = e.currentTarget.currentTime;
              setCurrentTime(t);
              onTimeUpdate?.(t);
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onClick={togglePlay}
          />

          {/* Safe inset reference guides */}
          {showGuides && (
            <>
              {(wmPosition === 'top-right' || wmPosition === 'bottom-right') && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 bottom-0 border-l border-dashed border-[#B7F36B]/70"
                  style={{ right: `${guideRightPct}%` }}
                />
              )}
              {(wmPosition === 'top-left' || wmPosition === 'bottom-left') && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 bottom-0 border-l border-dashed border-[#B7F36B]/70"
                  style={{ left: `${guideLeftPct}%` }}
                />
              )}
              {(wmPosition === 'top-right' || wmPosition === 'top-left') && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-0 right-0 border-t border-dashed border-[#B7F36B]/70"
                  style={{ top: `${guideTopPct}%` }}
                />
              )}
              {(wmPosition === 'bottom-right' || wmPosition === 'bottom-left') && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-0 right-0 border-t border-dashed border-[#B7F36B]/70"
                  style={{ bottom: `${guideBottomPct}%` }}
                />
              )}
              <span
                className="pointer-events-none absolute font-mono text-[10px] text-[#B7F36B] bg-black/80 px-1.5 py-0.5 rounded whitespace-nowrap"
                style={{
                  top: wmPosition.startsWith('bottom') ? undefined : `calc(${wmTopPct + wmHeightPct}% + 6px)`,
                  bottom: wmPosition.startsWith('bottom') ? `calc(${100 - wmTopPct}% + 6px)` : undefined,
                  left: wmPosition.endsWith('left') ? `${wmLeftPct}%` : undefined,
                  right: wmPosition.endsWith('left') ? undefined : `${Math.max(1, 100 - (wmLeftPct + wmWidthPct))}%`,
                }}
              >
                {wmGeo.logoWidthPx}×{wmGeo.logoHeightPx}px · X:{wmGeo.xPx} Y:{wmGeo.yPx}
              </span>
            </>
          )}

          {/* Exact FOREVER Watermark relative to video frame */}
          {wmVisibleAtTime && (
            <div
              data-testid="watermark-overlay"
              aria-label="Watermark preview"
              className="pointer-events-none absolute flex items-center justify-center"
              style={{
                left: `${wmLeftPct}%`,
                top: `${wmTopPct}%`,
                width: `${wmWidthPct}%`,
                height: `${wmHeightPct}%`,
                opacity: watermark.opacity,
                mixBlendMode: getWatermarkBlendCss(watermark.blendMode),
                filter: buildWatermarkFilter(),
                backgroundColor: watermark.bgBoxEnabled
                  ? hexToRgba(watermark.bgBoxColor || '#080A0F', watermark.bgBoxOpacity ?? 0.65)
                  : 'transparent',
                padding: watermark.bgBoxEnabled ? `${Math.round((watermark.bgBoxPaddingPx ?? 12) * wmGeo.scaleFactor)}px` : '0px',
                borderRadius: watermark.bgBoxEnabled ? `${Math.round((watermark.bgBoxRadiusPx ?? 8) * wmGeo.scaleFactor)}px` : '0px',
              }}
            >
              <ActiveLogoGraphic watermark={watermark} />
            </div>
          )}

          {/* Live Subtitle Preview */}
          {showSubtitles && subtitleText && (
            <div className={`pointer-events-none absolute inset-x-[6%] flex ${subPosClass} ${subAlignClass} justify-center`}>
              <span
                className="px-3 py-1 rounded text-xs sm:text-sm md:text-base font-medium leading-snug max-w-[92%]"
                style={{
                  color: subtitleStyle?.textColor || '#FFFFFF',
                  backgroundColor: `rgba(0, 0, 0, ${subtitleStyle?.backgroundOpacity ?? 0.45})`,
                  textShadow:
                    subtitleStyle?.outlineWidth && subtitleStyle.outlineWidth > 0
                      ? `0 1px ${subtitleStyle.outlineWidth + 2}px ${subtitleStyle.outlineColor || '#000000'}`
                      : 'none',
                  fontFamily: subtitleStyle?.fontFamily || 'inherit',
                }}
              >
                {subtitleText}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Interactive waveform timeline + player controls */}
      <div className="px-4 py-3 border-t border-[#252B36] bg-[#11151D] space-y-2.5">
        {/* Waveform scrub bar */}
        <div className="relative h-8 flex items-end gap-[2px] cursor-pointer" onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
          handleSeek(ratio * realDuration);
        }}>
          {waveBars.map((pct, i) => {
            const barPos = i / waveBars.length;
            const passed = barPos <= (realDuration > 0 ? currentTime / realDuration : 0);
            return (
              <div
                key={i}
                className="flex-1 rounded-[1px] transition-colors"
                style={{
                  height: `${pct}%`,
                  backgroundColor: passed ? '#B7F36B' : '#252B36',
                }}
              />
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'Pause video preview' : 'Play video preview'}
              className="w-9 h-9 rounded-lg bg-[#B7F36B] text-[#080A0F] flex items-center justify-center hover:bg-[#C8F78A] transition-colors shrink-0"
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>
            <span className="font-mono text-xs text-[#A0A7B4] tabular-nums whitespace-nowrap">
              {formatTimecode(currentTime)} / {formatTimecode(realDuration)}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="range"
              aria-label="Seek timeline"
              min={0}
              max={realDuration || 12}
              step={0.05}
              value={Math.min(currentTime, realDuration || 12)}
              onChange={(e) => handleSeek(Number(e.target.value))}
              className="w-24 sm:w-40 accent-[#B7F36B]"
            />
          </div>

          <div className="flex items-center gap-2">
            {segments.length > 0 && (
              <button
                type="button"
                onClick={() => setUseTranslatedText((v) => !v)}
                className="px-2.5 py-1.5 text-xs rounded-md border border-[#252B36] text-[#A0A7B4] hover:text-white hover:border-[#363F4E] whitespace-nowrap shrink-0"
              >
                {useTranslatedText ? 'Translated Subs' : 'Original Subs'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Unmute preview audio' : 'Mute preview audio'}
              className="p-2 rounded-md text-[#A0A7B4] hover:text-white hover:bg-[#1C2230]"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              aria-label="Preview volume"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                setMuted(v === 0);
                if (videoRef.current) videoRef.current.volume = v;
              }}
              className="w-16 accent-[#B7F36B] hidden sm:block"
            />
            <button
              type="button"
              onClick={handleFullscreen}
              aria-label="Toggle fullscreen video preview"
              className="p-2 rounded-md text-[#A0A7B4] hover:text-white hover:bg-[#1C2230]"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
