import type {
  SubtitleStyle,
  SyncSegmentResult,
  TranscriptSegment,
  WatermarkGeometry,
  WatermarkPositionPreset,
} from '../types/studio';

/** Reference broadcast canvas specified by FOREVER Translate Studio. */
export const WATERMARK_REF_WIDTH = 1920;
export const WATERMARK_REF_HEIGHT = 1080;
export const WATERMARK_REF_PPI = 96;
export const WATERMARK_DEFAULT_INCHES = 1.5; // 1.5 * 96 = 144px
export const WATERMARK_DEFAULT_WIDTH_PERCENT = 6;
export const WATERMARK_MAX_WIDTH_PERCENT = 35;
export const WATERMARK_MIN_WIDTH_PERCENT = 2;

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

/**
 * Calculates exact watermark pixel placement relative to the actual video frame,
 * scaled proportionally from a 1920x1080 reference canvas @ 96 PPI where 1.5 inches equals 144px.
 * Supports top-right (default), top-left, bottom-right, bottom-left, center, and custom XY coordinates.
 */
export function calculateWatermarkGeometry(params: {
  frameWidth: number;
  frameHeight: number;
  logoNaturalWidth: number;
  logoNaturalHeight: number;
  widthPercent?: number;
  marginInchesRef?: number;
  positionPreset?: WatermarkPositionPreset;
  customXPercent?: number;
  customYPercent?: number;
  marginTopInches?: number;
  marginRightInches?: number;
  marginBottomInches?: number;
  marginLeftInches?: number;
  lockAspectRatio?: boolean;
  heightPercentOverride?: number | null;
  autoScale?: boolean;
  minDimensionPx?: number;
  maxDimensionPx?: number;
}): WatermarkGeometry {
  const frameWidth = Math.max(1, Math.round(params.frameWidth));
  const frameHeight = Math.max(1, Math.round(params.frameHeight));
  const naturalW = Math.max(1, params.logoNaturalWidth || 1600);
  const naturalH = Math.max(1, params.logoNaturalHeight || 360);
  const aspectRatio = naturalW / naturalH;

  const widthPercentClamped = clamp(
    params.widthPercent ?? WATERMARK_DEFAULT_WIDTH_PERCENT,
    WATERMARK_MIN_WIDTH_PERCENT,
    WATERMARK_MAX_WIDTH_PERCENT
  );
  const marginInches = clamp(params.marginInchesRef ?? WATERMARK_DEFAULT_INCHES, 0, 4);
  const referenceInsetPx = marginInches * WATERMARK_REF_PPI; // 144px default

  // Proportional scaling based on reference frame dimensions (keeps insets balanced on 9:16, 1:1, 4:3, 1080p, 4K)
  const scaleFactorX = frameWidth / WATERMARK_REF_WIDTH;
  const scaleFactorY = frameHeight / WATERMARK_REF_HEIGHT;
  const uniformScale = Math.min(scaleFactorX, scaleFactorY);

  const rawLogoWidth =
    params.autoScale === false
      ? (WATERMARK_REF_WIDTH * (widthPercentClamped / 100))
      : frameWidth * (widthPercentClamped / 100);

  const minDim = clamp(params.minDimensionPx ?? 16, 8, frameWidth);
  const maxDim = clamp(params.maxDimensionPx ?? frameWidth, minDim, frameWidth);
  const logoWidthPx = Math.max(16, Math.round(clamp(rawLogoWidth, minDim, maxDim)));

  let logoHeightPx = Math.max(8, Math.round(logoWidthPx / aspectRatio));
  if (params.lockAspectRatio === false && params.heightPercentOverride && params.heightPercentOverride > 0) {
    logoHeightPx = Math.max(8, Math.round(frameHeight * (clamp(params.heightPercentOverride, 1, 50) / 100)));
  }

  const topIn = clamp(params.marginTopInches ?? marginInches, 0, 4);
  const rightIn = clamp(params.marginRightInches ?? marginInches, 0, 4);
  const bottomIn = clamp(params.marginBottomInches ?? marginInches, 0, 4);
  const leftIn = clamp(params.marginLeftInches ?? marginInches, 0, 4);

  const insetTopPx = Math.round(topIn * WATERMARK_REF_PPI * uniformScale);
  const insetRightPx = Math.round(rightIn * WATERMARK_REF_PPI * uniformScale);
  const insetBottomPx = Math.round(bottomIn * WATERMARK_REF_PPI * uniformScale);
  const insetLeftPx = Math.round(leftIn * WATERMARK_REF_PPI * uniformScale);

  const maxSafeX = Math.max(0, frameWidth - logoWidthPx);
  const maxSafeY = Math.max(0, frameHeight - logoHeightPx);
  const preset = params.positionPreset || 'top-right';

  let xPx = frameWidth - insetRightPx - logoWidthPx;
  let yPx = insetTopPx;

  if (preset === 'top-left') {
    xPx = insetLeftPx;
    yPx = insetTopPx;
  } else if (preset === 'bottom-right') {
    xPx = frameWidth - insetRightPx - logoWidthPx;
    yPx = frameHeight - insetBottomPx - logoHeightPx;
  } else if (preset === 'bottom-left') {
    xPx = insetLeftPx;
    yPx = frameHeight - insetBottomPx - logoHeightPx;
  } else if (preset === 'center') {
    xPx = Math.round((frameWidth - logoWidthPx) / 2);
    yPx = Math.round((frameHeight - logoHeightPx) / 2);
  } else if (preset === 'custom') {
    const cx = clamp(params.customXPercent ?? 80, 0, 100) / 100;
    const cy = clamp(params.customYPercent ?? 10, 0, 100) / 100;
    xPx = Math.round(maxSafeX * cx);
    yPx = Math.round(maxSafeY * cy);
  }

  xPx = clamp(xPx, 0, maxSafeX);
  yPx = clamp(yPx, 0, maxSafeY);

  return {
    frameWidth,
    frameHeight,
    scaleFactor: Number(uniformScale.toFixed(4)),
    logoWidthPx,
    logoHeightPx,
    insetTopPx,
    insetRightPx,
    insetBottomPx,
    insetLeftPx,
    xPx,
    yPx,
    widthPercentClamped,
    referenceInsetPx: Math.round(referenceInsetPx),
  };
}

/** Format seconds as HH:MM:SS,mmm (SRT) */
export function formatSrtTime(totalSec: number): string {
  const safe = Math.max(0, totalSec);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const s = Math.floor(totalMs / 1000) % 60;
  const m = Math.floor(totalMs / 60000) % 60;
  const h = Math.floor(totalMs / 3600000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/** Format seconds as HH:MM:SS.mmm (VTT) */
export function formatVttTime(totalSec: number): string {
  return formatSrtTime(totalSec).replace(',', '.');
}

/** Format seconds as H:MM:SS.cc (ASS) */
export function formatAssTime(totalSec: number): string {
  const safe = Math.max(0, totalSec);
  const totalCs = Math.round(safe * 100);
  const cs = totalCs % 100;
  const s = Math.floor(totalCs / 100) % 60;
  const m = Math.floor(totalCs / 6000) % 60;
  const h = Math.floor(totalCs / 360000);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/** Format seconds as compact UI timecode MM:SS or HH:MM:SS */
export function formatTimecode(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const s = safe % 60;
  const m = Math.floor(safe / 60) % 60;
  const h = Math.floor(safe / 3600);
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function hexToAssColor(hex: string, alpha01 = 1): string {
  const clean = hex.replace('#', '').padEnd(6, '0').slice(0, 6);
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  const a = Math.round((1 - clamp(alpha01, 0, 1)) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `&H${a}${b}${g}${r}`.toUpperCase();
}

export function generateSrt(segments: TranscriptSegment[], useTranslated = true): string {
  return segments
    .filter((s) => (useTranslated ? s.translatedText || s.sourceText : s.sourceText).trim().length > 0)
    .map((seg, i) => {
      const text = (useTranslated ? seg.translatedText || seg.sourceText : seg.sourceText).trim();
      const end = Math.max(seg.endSec, seg.startSec + 0.5);
      return `${i + 1}\n${formatSrtTime(seg.startSec)} --> ${formatSrtTime(end)}\n${text}`;
    })
    .join('\n\n')
    .concat('\n');
}

export function generateVtt(segments: TranscriptSegment[], useTranslated = true): string {
  const cues = segments
    .filter((s) => (useTranslated ? s.translatedText || s.sourceText : s.sourceText).trim().length > 0)
    .map((seg, i) => {
      const text = (useTranslated ? seg.translatedText || seg.sourceText : seg.sourceText).trim();
      const end = Math.max(seg.endSec, seg.startSec + 0.5);
      return `${i + 1}\n${formatVttTime(seg.startSec)} --> ${formatVttTime(end)}\n${text}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${cues}\n`;
}

export function generateAss(
  segments: TranscriptSegment[],
  style: SubtitleStyle,
  videoWidth = 1920,
  videoHeight = 1080,
  fontOverride?: string,
  useTranslated = true
): string {
  const font = fontOverride || style.fontFamily || 'Noto Sans Devanagari';
  const scaledFontSize = Math.max(18, Math.round((style.fontSize / 1080) * videoHeight));
  const primary = hexToAssColor(style.textColor, 1);
  const outline = hexToAssColor(style.outlineColor, 1);
  const back = hexToAssColor('#000000', style.backgroundOpacity);

  // ASS alignment: 1-3 bottom, 4-6 middle, 7-9 top
  let align = 2;
  const colOffset = style.alignment === 'left' ? -1 : style.alignment === 'right' ? 1 : 0;
  if (style.position === 'bottom') align = 2 + colOffset;
  else if (style.position === 'center') align = 5 + colOffset;
  else align = 8 + colOffset;

  const marginV = Math.round(videoHeight * 0.06);
  const marginLR = Math.round(videoWidth * 0.05);
  const borderStyle = style.backgroundOpacity > 0.05 ? 3 : 1;

  const header = [
    '[Script Info]',
    'Title: FOREVER Translate Studio Export',
    'ScriptType: v4.00+',
    `PlayResX: ${videoWidth}`,
    `PlayResY: ${videoHeight}`,
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${font},${scaledFontSize},${primary},${primary},${outline},${back},0,0,0,0,100,100,0,0,${borderStyle},${Math.max(0, style.outlineWidth)},${Math.max(0, style.shadow)},${align},${marginLR},${marginLR},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ].join('\n');

  const events = segments
    .filter((s) => (useTranslated ? s.translatedText || s.sourceText : s.sourceText).trim().length > 0)
    .map((seg) => {
      const rawText = (useTranslated ? seg.translatedText || seg.sourceText : seg.sourceText)
        .trim()
        .replace(/\r?\n/g, '\\N');
      const end = Math.max(seg.endSec, seg.startSec + 0.5);
      return `Dialogue: 0,${formatAssTime(seg.startSec)},${formatAssTime(end)},Default,${seg.speaker.replace(/,/g, ' ')},0,0,0,,${rawText}`;
    })
    .join('\n');

  return `${header}\n${events}\n`;
}

/**
 * Plans modest, natural audio timing adjustments for translated segments so
 * narration fits original video timing without overlaps or extreme acceleration.
 */
export function planAudioSynchronization(
  segments: Array<{ id: string; startSec: number; endSec: number; audioDurationSec: number }>,
  totalVideoDurationSec: number,
  options?: { minTempo?: number; maxTempo?: number; minGapSec?: number }
): SyncSegmentResult[] {
  const minTempo = options?.minTempo ?? 0.88;
  const maxTempo = options?.maxTempo ?? 1.28;
  const minGapSec = options?.minGapSec ?? 0.08;

  const sorted = [...segments].sort((a, b) => a.startSec - b.startSec);
  const results: SyncSegmentResult[] = [];
  let cursor = 0;

  for (let i = 0; i < sorted.length; i++) {
    const seg = sorted[i];
    const nextStart = i + 1 < sorted.length ? sorted[i + 1].startSec : totalVideoDurationSec;
    const startSec = Math.max(seg.startSec, cursor);
    const availableUntilNext = Math.max(0.4, nextStart - startSec - minGapSec);
    const nominalSlot = Math.max(0.4, seg.endSec - seg.startSec);
    const targetDurationSec = Math.max(nominalSlot, Math.min(availableUntilNext, nominalSlot + 0.8));

    const audioDurationSec = Math.max(0.1, seg.audioDurationSec);
    let tempo = 1;
    if (audioDurationSec > targetDurationSec) {
      tempo = clamp(audioDurationSec / targetDurationSec, 1, maxTempo);
    } else if (audioDurationSec < nominalSlot * 0.65 && nominalSlot > 1.2) {
      // Very gentle slow-down only when translation is noticeably shorter
      tempo = clamp(audioDurationSec / (nominalSlot * 0.8), minTempo, 1);
    }

    tempo = Number(tempo.toFixed(3));
    const effectiveDurationSec = Number((audioDurationSec / tempo).toFixed(3));
    const overflowSec = Number(Math.max(0, startSec + effectiveDurationSec - Math.max(totalVideoDurationSec, nextStart)).toFixed(3));
    const endSec = Number(Math.min(totalVideoDurationSec, Math.max(seg.endSec, startSec + effectiveDurationSec)).toFixed(3));

    cursor = startSec + effectiveDurationSec + minGapSec;
    results.push({
      id: seg.id,
      startSec: Number(startSec.toFixed(3)),
      endSec,
      targetDurationSec: Number(targetDurationSec.toFixed(3)),
      audioDurationSec: Number(audioDurationSec.toFixed(3)),
      tempo,
      effectiveDurationSec,
      overflowSec,
      needsSubtitleAdjust: overflowSec > 0.15 || tempo >= maxTempo - 0.01,
    });
  }

  return results;
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .normalize('NFKC')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '');
  return cleaned.slice(0, 96) || 'forever_media';
}

export function isSupportedVideoExt(filename: string): boolean {
  const lower = filename.toLowerCase();
  return ['.mp4', '.mov', '.mkv', '.avi', '.webm', '.m4v'].some((ext) => lower.endsWith(ext));
}

export function isSupportedAudioExt(filename: string): boolean {
  const lower = filename.toLowerCase();
  return ['.mp3', '.wav', '.aac', '.flac', '.m4a'].some((ext) => lower.endsWith(ext));
}

export function isSupportedLogoExt(filename: string): boolean {
  const lower = filename.toLowerCase();
  return ['.png', '.jpg', '.jpeg', '.svg', '.webp'].some((ext) => lower.endsWith(ext));
}

export function expandBatchMatrix(projectIds: string[], targetLanguages: string[]): Array<{ projectId: string; targetLanguage: string }> {
  const pairs: Array<{ projectId: string; targetLanguage: string }> = [];
  const seen = new Set<string>();
  for (const projectId of projectIds) {
    for (const targetLanguage of targetLanguages) {
      const key = `${projectId}::${targetLanguage}`;
      if (!seen.has(key)) {
        seen.add(key);
        pairs.push({ projectId, targetLanguage });
      }
    }
  }
  return pairs;
}

export function resolveOutputDimensions(
  sourceWidth: number,
  sourceHeight: number,
  target: 'source' | '720p' | '1080p' | '4k'
): { width: number; height: number } {
  const w = Math.max(2, sourceWidth || 1280);
  const h = Math.max(2, sourceHeight || 720);
  if (target === 'source') {
    return { width: w % 2 === 0 ? w : w - 1, height: h % 2 === 0 ? h : h - 1 };
  }
  const targetShortEdge = target === '720p' ? 720 : target === '1080p' ? 1080 : 2160;
  const isLandscape = w >= h;
  const aspect = w / h;
  let outW: number;
  let outH: number;
  if (isLandscape) {
    outH = targetShortEdge;
    outW = Math.round(outH * aspect);
  } else {
    outW = targetShortEdge;
    outH = Math.round(outW / aspect);
  }
  // H.264 yuv420p requires even dimensions
  if (outW % 2 !== 0) outW += 1;
  if (outH % 2 !== 0) outH += 1;
  return { width: outW, height: outH };
}

export function calculateTargetProgress(stage: string): number {
  switch (stage) {
    case 'waiting': return 0;
    case 'extracting_audio': return 12;
    case 'transcribing': return 28;
    case 'translating': return 46;
    case 'generating_voice': return 64;
    case 'synchronizing_audio': return 78;
    case 'rendering_video': return 90;
    case 'verifying_output': return 96;
    case 'completed': return 100;
    default: return 0;
  }
}
