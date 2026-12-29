import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  calculateWatermarkGeometry,
  clamp,
} from '../src/utils/studioMath.ts';
import type {
  AudioMixSettings,
  ExportFormat,
  ExportQuality,
  SubtitleExportMode,
  WatermarkSettings,
} from '../src/types/studio.ts';

export interface MediaProbeResult {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  fileSizeBytes: number;
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec: string;
  audioCodec: string;
}

export function runProcess(cmd: string, args: string[], timeoutMs = 180000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let finished = false;

    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        proc.kill('SIGKILL');
        reject(new Error(`${cmd} timed out after ${Math.round(timeoutMs / 1000)}s`));
      }
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    proc.on('error', (err) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    proc.on('close', (code) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        if (code === 0) {
          resolve({ stdout, stderr });
        } else {
          reject(new Error(`${cmd} exited with code ${code}: ${stderr.slice(-600)}`));
        }
      }
    });
  });
}

export async function checkBinaryVersion(cmd: string, flag = '-version'): Promise<{ available: boolean; version: string }> {
  try {
    const { stdout, stderr } = await runProcess(cmd, [flag], 5000);
    const firstLine = (stdout || stderr).split('\n')[0] || 'available';
    return { available: true, version: firstLine.trim() };
  } catch {
    return { available: false, version: 'missing' };
  }
}

export async function probeMedia(filePath: string): Promise<MediaProbeResult> {
  const { stdout } = await runProcess(
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    20000
  );
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string; size?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
      avg_frame_rate?: string;
    }>;
  };
  const streams = parsed.streams || [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  let fps = 30;
  const rateStr = videoStream?.avg_frame_rate || videoStream?.r_frame_rate || '30/1';
  if (rateStr.includes('/')) {
    const [num, den] = rateStr.split('/').map(Number);
    if (den > 0 && num > 0) fps = Number((num / den).toFixed(2));
  }

  let fileSizeBytes = Number(parsed.format?.size || 0);
  if (!fileSizeBytes && fs.existsSync(filePath)) {
    fileSizeBytes = fs.statSync(filePath).size;
  }

  return {
    durationSec: Number(Number(parsed.format?.duration || 0).toFixed(2)),
    width: Number(videoStream?.width || 0),
    height: Number(videoStream?.height || 0),
    fps,
    fileSizeBytes,
    hasVideo: Boolean(videoStream),
    hasAudio: Boolean(audioStream),
    videoCodec: videoStream?.codec_name || 'none',
    audioCodec: audioStream?.codec_name || 'none',
  };
}

export async function extractAudioWav(videoPath: string, outWavPath: string): Promise<void> {
  await runProcess('ffmpeg', [
    '-y',
    '-i', videoPath,
    '-vn',
    '-acodec', 'pcm_s16le',
    '-ar', '16000',
    '-ac', '1',
    outWavPath,
  ]);
}

/** Generate a real transparent FOREVER wordmark PNG using FFmpeg drawtext on RGBA canvas. */
export async function renderWordmarkLogoPng(outPngPath: string): Promise<{ width: number; height: number }> {
  const width = 960;
  const height = 220;
  const fontCandidates = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  ];
  const fontFile = fontCandidates.find((p) => fs.existsSync(p));
  const drawText = fontFile
    ? `drawtext=fontfile='${fontFile}':text='FOREVER':fontcolor=white@1.0:fontsize=148:x=(w-text_w)/2:y=(h-text_h)/2:shadowcolor=black@0.35:shadowx=0:shadowy=4`
    : `drawtext=text='FOREVER':fontcolor=white@1.0:fontsize=148:x=(w-text_w)/2:y=(h-text_h)/2`;

  await runProcess('ffmpeg', [
    '-y',
    '-f', 'lavfi',
    '-i', `color=c=black@0.0:s=${width}x${height}:d=1,format=rgba`,
    '-vf', drawText,
    '-frames:v', '1',
    '-pix_fmt', 'rgba',
    outPngPath,
  ]);
  return { width, height };
}

/** Create a real playable 12-second 1280x720 H.264/AAC documentary sample MP4 from the generated Himalayan image. */
export async function generateSampleDocumentaryMp4(outMp4Path: string, imagePath: string): Promise<void> {
  const duration = 12;
  if (fs.existsSync(imagePath)) {
    // Gentle atmospheric motion + soft warm chord ambient audio bed
    await runProcess('ffmpeg', [
      '-y',
      '-loop', '1',
      '-t', String(duration),
      '-i', imagePath,
      '-f', 'lavfi',
      '-t', String(duration),
      '-i', 'sine=frequency=196:sample_rate=44100',
      '-f', 'lavfi',
      '-t', String(duration),
      '-i', 'sine=frequency=293.66:sample_rate=44100',
      '-filter_complex',
      `[0:v]scale=1360:-1,crop=1280:720:'(iw-1280)/2 + (iw-1280)/2*sin(t/6)':'(ih-720)/2',fps=30,format=yuv420p[v];[1:a]volume=0.04,afade=t=in:st=0:d=1.5,afade=t=out:st=10:d=2[a1];[2:a]volume=0.025,afade=t=in:st=0:d=1.5,afade=t=out:st=10:d=2[a2];[a1][a2]amix=inputs=2:duration=first[a]`,
      '-map', '[v]',
      '-map', '[a]',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '22',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', '+faststart',
      outMp4Path,
    ], 60000);
  } else {
    await runProcess('ffmpeg', [
      '-y',
      '-f', 'lavfi',
      '-t', String(duration),
      '-i', 'color=c=#0F172A:s=1280x720:r=30',
      '-f', 'lavfi',
      '-t', String(duration),
      '-i', 'sine=frequency=220:sample_rate=44100',
      '-filter_complex', '[1:a]volume=0.04[a]',
      '-map', '0:v',
      '-map', '[a]',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      outMp4Path,
    ], 30000);
  }
}

export async function generateVideoThumbnail(videoPath: string, outJpgPath: string): Promise<boolean> {
  try {
    await runProcess('ffmpeg', [
      '-y',
      '-ss', '0.5',
      '-i', videoPath,
      '-frames:v', '1',
      '-q:v', '3',
      '-vf', 'scale=640:-2',
      outJpgPath,
    ], 20000);
    return fs.existsSync(outJpgPath);
  } catch {
    return false;
  }
}

function buildAtempoChain(tempo: number): string {
  let t = clamp(tempo, 0.5, 2.0);
  const filters: string[] = [];
  while (t > 2.0) {
    filters.push('atempo=2.0');
    t /= 2.0;
  }
  while (t < 0.5) {
    filters.push('atempo=0.5');
    t *= 2.0;
  }
  filters.push(`atempo=${t.toFixed(3)}`);
  return filters.join(',');
}

/**
 * Generates a silent WAV track of exact duration (fallback if no TTS clips exist or user wants original audio only).
 */
export async function generateSilentWav(outWavPath: string, durationSec: number): Promise<void> {
  await runProcess('ffmpeg', [
    '-y',
    '-f', 'lavfi',
    '-i', 'anullsrc=r=44100:cl=stereo',
    '-t', Math.max(0.5, durationSec).toFixed(2),
    outWavPath,
  ]);
}

/**
 * Builds a single synchronized narration WAV from timestamped segment WAV files
 * and mixes it cleanly with original audio using FFmpeg filters + optional ducking + loudnorm.
 */
export async function buildMixedAudioTrack(params: {
  sourceVideoPath: string;
  sourceHasAudio: boolean;
  totalDurationSec: number;
  segmentClips: Array<{ wavPath: string; startSec: number; tempo: number }>;
  audioMix: AudioMixSettings;
  outMixedWavPath: string;
  tempDir: string;
}): Promise<void> {
  const safeDuration = Math.max(0.5, params.totalDurationSec);
  const narrationWavPath = path.join(params.tempDir, `narr_${Date.now()}.wav`);

  if (params.segmentClips.length === 0) {
    if (params.sourceHasAudio) {
      await runProcess('ffmpeg', [
        '-y',
        '-i', params.sourceVideoPath,
        '-vn',
        '-af', `volume=${clamp(params.audioMix.originalVolume || 0.85, 0, 1.5).toFixed(2)},apad=whole_dur=${safeDuration.toFixed(2)}`,
        '-t', safeDuration.toFixed(2),
        '-ar', '44100',
        '-ac', '2',
        params.outMixedWavPath,
      ]);
      return;
    }
    await generateSilentWav(params.outMixedWavPath, safeDuration);
    return;
  }

  // First assemble timed narration stem preserving exact segment offsets & natural tempo
  const inputs: string[] = [];
  const filterParts: string[] = [];
  const mixLabels: string[] = [];

  params.segmentClips.forEach((clip, idx) => {
    inputs.push('-i', clip.wavPath);
    const delayMs = Math.max(0, Math.round(clip.startSec * 1000));
    const atempo = buildAtempoChain(clip.tempo);
    const vol = clamp(params.audioMix.translatedVolume, 0, 1.5).toFixed(2);
    const label = `[seg${idx}]`;
    filterParts.push(
      `[${idx}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,${atempo},volume=${vol},adelay=${delayMs}|${delayMs}${label}`
    );
    mixLabels.push(label);
  });

  if (mixLabels.length === 1) {
    filterParts.push(`${mixLabels[0]}apad=whole_dur=${safeDuration.toFixed(2)},atrim=0:${safeDuration.toFixed(2)}[narr]`);
  } else {
    filterParts.push(
      `${mixLabels.join('')}amix=inputs=${mixLabels.length}:normalize=0:dropout_transition=0,apad=whole_dur=${safeDuration.toFixed(2)},atrim=0:${safeDuration.toFixed(2)}[narr]`
    );
  }

  await runProcess('ffmpeg', [
    '-y',
    ...inputs,
    '-filter_complex', filterParts.join(';'),
    '-map', '[narr]',
    '-ar', '44100',
    '-ac', '2',
    '-t', safeDuration.toFixed(2),
    narrationWavPath,
  ]);

  // Mix narration stem with original audio if present & requested
  const keepBg = params.audioMix.mode !== 'replace_dialogue' || params.audioMix.originalVolume > 0.01;
  if (params.sourceHasAudio && keepBg) {
    const bgLevel = clamp(
      params.audioMix.mode === 'keep_music'
        ? params.audioMix.musicVolume * 0.65
        : params.audioMix.mode === 'keep_ambient'
          ? params.audioMix.ambientVolume * 0.65
          : params.audioMix.originalVolume,
      0,
      1.2
    );
    const bgVol = Math.max(0.0, bgLevel).toFixed(2);

    const mixFilter = params.audioMix.duckingEnabled
      ? `[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${bgVol}[bg];[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,asplit=2[sc][vox];[bg][sc]sidechaincompress=threshold=0.04:ratio=6:attack=40:release=350[bgduck];[bgduck][vox]amix=inputs=2:normalize=0:duration=longest,loudnorm=I=-16:TP=-1.5:LRA=11[out]`
      : `[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${bgVol}[bg];[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[vox];[bg][vox]amix=inputs=2:normalize=0:duration=longest,loudnorm=I=-16:TP=-1.5:LRA=11[out]`;

    await runProcess('ffmpeg', [
      '-y',
      '-i', params.sourceVideoPath,
      '-i', narrationWavPath,
      '-filter_complex', mixFilter,
      '-map', '[out]',
      '-t', safeDuration.toFixed(2),
      '-ar', '44100',
      '-ac', '2',
      params.outMixedWavPath,
    ]);
  } else {
    await runProcess('ffmpeg', [
      '-y',
      '-i', narrationWavPath,
      '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11',
      '-t', safeDuration.toFixed(2),
      '-ar', '44100',
      '-ac', '2',
      params.outMixedWavPath,
    ]);
  }

  try {
    if (fs.existsSync(narrationWavPath)) fs.unlinkSync(narrationWavPath);
  } catch {
    // non-fatal cleanup
  }
}

function escapeFfFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

/**
 * Renders the final playable MP4 video containing:
 * - original video footage scaled cleanly to target resolution (preserving aspect ratio)
 * - synchronized translated/mixed audio track
 * - optional permanently burned-in ASS subtitles (supports Devanagari, Arabic, CJK, Latin)
 * - optional top-right FOREVER logo watermark positioned via 1920x1080 @ 96 PPI reference math
 */
export async function renderFinalMp4(params: {
  sourceVideoPath: string;
  mixedAudioPath: string;
  outputMp4Path: string;
  outWidth: number;
  outHeight: number;
  targetFps: number;
  format?: ExportFormat;
  quality: ExportQuality;
  videoBitrateKbps?: number;
  audioBitrateKbps?: number;
  subtitleMode: SubtitleExportMode;
  assFilePath: string | null;
  watermark: WatermarkSettings;
  logoFilePath: string | null;
  logoNaturalWidth: number;
  logoNaturalHeight: number;
  durationSec: number;
}): Promise<void> {
  const inputs: string[] = ['-y', '-i', params.sourceVideoPath, '-i', params.mixedAudioPath];
  const filterChain: string[] = [];

  // Scale cleanly while maintaining even dimensions for yuv420p
  filterChain.push(`[0:v]scale=${params.outWidth}:${params.outHeight}:force_original_aspect_ratio=decrease,pad=${params.outWidth}:${params.outHeight}:(ow-iw)/2:(oh-ih)/2,setsar=1[vscaled]`);
  let currentVideo = '[vscaled]';

  // Burn in ASS subtitles if enabled
  if (params.subtitleMode === 'burned_in' && params.assFilePath && fs.existsSync(params.assFilePath)) {
    const escapedAss = escapeFfFilterPath(params.assFilePath);
    filterChain.push(`${currentVideo}ass='${escapedAss}'[vsub]`);
    currentVideo = '[vsub]';
  }

  // Composite FOREVER logo watermark if enabled
  if (params.watermark.enabled && params.logoFilePath && fs.existsSync(params.logoFilePath)) {
    inputs.push('-i', params.logoFilePath);
    const geo = calculateWatermarkGeometry({
      frameWidth: params.outWidth,
      frameHeight: params.outHeight,
      logoNaturalWidth: params.logoNaturalWidth,
      logoNaturalHeight: params.logoNaturalHeight,
      widthPercent: params.watermark.widthPercent,
      marginInchesRef: params.watermark.marginInchesRef,
      positionPreset: params.watermark.positionPreset,
      customXPercent: params.watermark.customXPercent,
      customYPercent: params.watermark.customYPercent,
      marginTopInches: params.watermark.marginTopInches,
      marginRightInches: params.watermark.marginRightInches,
      marginBottomInches: params.watermark.marginBottomInches,
      marginLeftInches: params.watermark.marginLeftInches,
      lockAspectRatio: params.watermark.lockAspectRatio,
      heightPercentOverride: params.watermark.heightPercentOverride,
      autoScale: params.watermark.autoScale,
      minDimensionPx: params.watermark.minDimensionPx,
      maxDimensionPx: params.watermark.maxDimensionPx,
    });
    const alpha = clamp(params.watermark.opacity, 0.0, 1.0);
    const alphaStr = Math.max(0.01, alpha).toFixed(2);
    const shadowAlpha = clamp(params.watermark.shadowOpacity ?? 0.45, 0.05, 1.0);
    const contrast = clamp(params.watermark.contrast ?? 1.0, 0.5, 2.5);
    const brightness = clamp(params.watermark.brightness ?? 1.0, 0.5, 1.8);
    const rawBlend = params.watermark.blendMode || 'normal';
    const allowedBlendModes = new Set(['normal', 'overlay', 'screen', 'softlight', 'multiply', 'lighten']);
    const blendMode = allowedBlendModes.has(rawBlend) ? rawBlend : 'normal';

    let enableExpr = '';
    if (params.watermark.timingMode === 'range') {
      const start = Math.max(0, Number(params.watermark.startSec ?? 0));
      const end = Math.max(start + 0.1, Number(params.watermark.endSec ?? params.durationSec));
      enableExpr = `:enable='between(t,${start.toFixed(2)},${end.toFixed(2)})'`;
    }

    const adjustChain =
      Math.abs(contrast - 1) > 0.01 || Math.abs(brightness - 1) > 0.01
        ? `,lutrgb=r='clip(((val-127.5)*${contrast.toFixed(2)}+127.5)*${brightness.toFixed(2)},0,255)':g='clip(((val-127.5)*${contrast.toFixed(2)}+127.5)*${brightness.toFixed(2)},0,255)':b='clip(((val-127.5)*${contrast.toFixed(2)}+127.5)*${brightness.toFixed(2)},0,255)'`
        : '';

    const canBlendRoi =
      blendMode !== 'normal' &&
      geo.xPx >= 0 &&
      geo.yPx >= 0 &&
      geo.logoWidthPx >= 2 &&
      geo.logoHeightPx >= 2 &&
      geo.xPx + geo.logoWidthPx <= params.outWidth &&
      geo.yPx + geo.logoHeightPx <= params.outHeight;

    if (canBlendRoi) {
      let baseForBlend = currentVideo;
      if (params.watermark.shadowEnabled) {
        filterChain.push(
          `[2:v]format=rgba,scale=${geo.logoWidthPx}:${geo.logoHeightPx}:flags=lanczos${adjustChain},format=rgba,split=2[wm_base][wm_sh_src]`
        );
        filterChain.push(
          `[wm_sh_src]colorchannelmixer=rr=0:gg=0:bb=0:aa=${(alpha * shadowAlpha).toFixed(2)}[wm_sh]`
        );
        filterChain.push(
          `${currentVideo}[wm_sh]overlay=${geo.xPx + 2}:${geo.yPx + 3}:format=auto${enableExpr}[vsh]`
        );
        baseForBlend = '[vsh]';
      } else {
        filterChain.push(
          `[2:v]format=rgba,scale=${geo.logoWidthPx}:${geo.logoHeightPx}:flags=lanczos${adjustChain},format=rgba[wm_base]`
        );
      }
      filterChain.push(`${baseForBlend}split=2[v_main][v_roi_src]`);
      filterChain.push(
        `[v_roi_src]crop=${geo.logoWidthPx}:${geo.logoHeightPx}:${geo.xPx}:${geo.yPx},format=gbrp[roi_rgb]`
      );
      filterChain.push(
        `[wm_base]colorchannelmixer=aa=${alphaStr},split=2[wm_c][wm_a_src]`
      );
      filterChain.push(`[wm_c]format=gbrp[wm_rgb]`);
      filterChain.push(`[wm_a_src]format=gbrap,alphaextract[wm_gray]`);
      filterChain.push(
        `[roi_rgb][wm_rgb]blend=all_mode=${blendMode}:shortest=0:repeatlast=1[blended_rgb]`
      );
      filterChain.push(`[blended_rgb][wm_gray]alphamerge[wm_blended]`);
      filterChain.push(
        `[v_main][wm_blended]overlay=${geo.xPx}:${geo.yPx}:format=auto${enableExpr}[vout]`
      );
    } else if (params.watermark.shadowEnabled) {
      filterChain.push(
        `[2:v]format=rgba,scale=${geo.logoWidthPx}:${geo.logoHeightPx}:flags=lanczos${adjustChain},format=rgba,split=2[wm_base][wm_sh_src]`
      );
      filterChain.push(
        `[wm_sh_src]colorchannelmixer=rr=0:gg=0:bb=0:aa=${(alpha * shadowAlpha).toFixed(2)}[wm_sh]`
      );
      filterChain.push(
        `[wm_base]colorchannelmixer=aa=${alphaStr}[wm]`
      );
      filterChain.push(
        `${currentVideo}[wm_sh]overlay=${geo.xPx + 2}:${geo.yPx + 3}:format=auto${enableExpr}[vsh]`
      );
      filterChain.push(`[vsh][wm]overlay=${geo.xPx}:${geo.yPx}:format=auto${enableExpr}[vout]`);
    } else {
      filterChain.push(
        `[2:v]format=rgba,scale=${geo.logoWidthPx}:${geo.logoHeightPx}:flags=lanczos${adjustChain},format=rgba,colorchannelmixer=aa=${alphaStr}[wm]`
      );
      filterChain.push(`${currentVideo}[wm]overlay=${geo.xPx}:${geo.yPx}:format=auto${enableExpr}[vout]`);
    }
    currentVideo = '[vout]';
  }

  const fmt = params.format || 'mp4';
  const crf = params.quality === 'high' ? '20' : '25';
  const preset = params.quality === 'high' ? 'medium' : 'veryfast';
  const audioBr = clamp(Math.round(params.audioBitrateKbps || 192), 64, 384);
  const fpsVal = clamp(Math.round(params.targetFps || 30), 12, 60);

  const codecArgs: string[] =
    fmt === 'webm'
      ? [
          '-c:v', 'libvpx-vp9',
          '-crf', params.quality === 'high' ? '28' : '33',
          '-b:v', params.videoBitrateKbps ? `${clamp(Math.round(params.videoBitrateKbps), 500, 45000)}k` : '0',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'libopus',
          '-b:a', `${audioBr}k`,
        ]
      : [
          '-c:v', 'libx264',
          '-preset', preset,
          '-crf', crf,
          ...(params.videoBitrateKbps
            ? [
                '-maxrate', `${clamp(Math.round(params.videoBitrateKbps), 500, 45000)}k`,
                '-bufsize', `${clamp(Math.round(params.videoBitrateKbps * 2), 1000, 90000)}k`,
              ]
            : []),
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', `${audioBr}k`,
          '-ar', '44100',
          ...(fmt === 'mp4' || fmt === 'mov' ? ['-movflags', '+faststart'] : []),
        ];

  const args: string[] = [
    ...inputs,
    '-filter_complex', filterChain.join(';'),
    '-map', currentVideo,
    '-map', '1:a',
    ...codecArgs,
    '-r', String(fpsVal),
    '-t', Math.max(0.5, params.durationSec).toFixed(2),
    params.outputMp4Path,
  ];

  await runProcess('ffmpeg', args, 300000);
}
