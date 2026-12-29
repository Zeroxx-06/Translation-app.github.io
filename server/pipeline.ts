import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  AUDIO_DIR,
  EXPORTS_DIR,
  LOGOS_DIR,
  TEMP_DIR,
  getJob,
  getProject,
  getSettings,
  isPathInside,
  listJobs,
  logHistoryEvent,
  saveJob,
  saveOutput,
  saveProject,
} from './db.ts';
import {
  buildMixedAudioTrack,
  extractAudioWav,
  probeMedia,
  renderFinalMp4,
  renderWordmarkLogoPng,
} from './ffmpeg.ts';
import { createTransparentLogoPng, renderStyledWatermarkPng } from './logoProcessor.ts';
import {
  executeSpeechSynthesis,
  executeTranscription,
  executeTranslation,
} from './aiProviders.ts';
import {
  splitTranscriptIntoTimedSegments,
} from './gemini.ts';
import {
  STAGE_LABELS,
  getLanguageByCode,
  getVoiceById,
} from '../src/data/catalog.ts';
import {
  calculateTargetProgress,
  generateAss,
  generateSrt,
  generateVtt,
  planAudioSynchronization,
  resolveOutputDimensions,
  sanitizeFilename,
} from '../src/utils/studioMath.ts';
import type {
  ExportFormat,
  ExportQuality,
  ExportResolution,
  ExportedOutput,
  ProcessingJob,
  SubtitleExportMode,
  TranscriptSegment,
  WatermarkSettings,
} from '../src/types/studio.ts';

const PUBLIC_DIR = path.resolve('./public');

let workerRunning = false;
let queuePaused = false;
const cancelledJobIds = new Set<string>();

export function isQueuePaused(): boolean {
  return queuePaused;
}

export function setQueuePaused(paused: boolean): void {
  queuePaused = paused;
  logHistoryEvent(paused ? 'queue_paused' : 'queue_resumed', paused ? 'Batch processing queue paused.' : 'Batch processing queue resumed.', 'info');
  if (!paused) {
    kickWorker();
  }
}

export function cancelJob(jobId: string): ProcessingJob | null {
  cancelledJobIds.add(jobId);
  const job = getJob(jobId);
  if (!job) return null;
  if (job.status === 'completed' || job.status === 'failed') return job;
  const updated = saveJob({
    ...job,
    status: 'cancelled',
    stageLabel: STAGE_LABELS.cancelled,
    errorMessage: 'Cancelled by user.',
  });
  logHistoryEvent('job_cancelled', `Cancelled job for ${job.projectName} (${getLanguageByCode(job.targetLanguage).name}).`, 'warning', job.projectId, job.id);
  return updated;
}

export function enqueueJob(params: {
  projectId: string;
  targetLanguage: string;
  voiceId?: string;
  format?: ExportFormat;
  resolution?: ExportResolution;
  quality?: ExportQuality;
  videoBitrateKbps?: number;
  audioBitrateKbps?: number;
  targetFps?: number;
  outputSubdir?: string;
  subtitleMode?: SubtitleExportMode;
  watermarkEnabled?: boolean;
  skipTts?: boolean;
}): ProcessingJob {
  const project = getProject(params.projectId);
  if (!project) {
    throw new Error('Project not found.');
  }
  const settings = getSettings();
  const now = new Date().toISOString();
  const job: ProcessingJob & { skipTts?: boolean } = {
    id: crypto.randomUUID(),
    projectId: project.id,
    projectName: project.name,
    targetLanguage: params.targetLanguage,
    voiceId: params.voiceId || project.speakers[0]?.voiceId || settings.defaultVoiceId,
    format: params.format || settings.defaultVideoFormat || 'mp4',
    resolution: params.resolution || settings.defaultOutputResolution,
    quality: params.quality || settings.defaultQuality,
    videoBitrateKbps: params.videoBitrateKbps ?? settings.defaultVideoBitrateKbps,
    audioBitrateKbps: params.audioBitrateKbps ?? settings.defaultAudioBitrateKbps,
    targetFps: params.targetFps ?? (settings.preserveFrameRate ? project.fps || 30 : settings.defaultTargetFps || 30),
    outputSubdir: params.outputSubdir?.trim() || '',
    subtitleMode: params.subtitleMode || project.subtitleMode || settings.defaultSubtitleMode,
    watermarkEnabled:
      params.watermarkEnabled ?? (settings.watermark.enabled && settings.watermark.applyByDefault !== false),
    status: 'waiting',
    stageLabel: params.skipTts ? 'Waiting (video + watermark render)' : STAGE_LABELS.waiting,
    progress: 0,
    errorMessage: null,
    providerTrace: null,
    outputId: null,
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    completedAt: null,
    skipTts: Boolean(params.skipTts),
  };

  saveJob(job);
  logHistoryEvent(
    'job_enqueued',
    `Queued ${project.name} → ${getLanguageByCode(params.targetLanguage).name}.`,
    'info',
    project.id,
    job.id
  );
  kickWorker();
  return job;
}

export function retryJob(jobId: string): ProcessingJob {
  const existing = getJob(jobId);
  if (!existing) {
    throw new Error('Job not found.');
  }
  cancelledJobIds.delete(jobId);
  const reset: ProcessingJob = {
    ...existing,
    status: 'waiting',
    stageLabel: STAGE_LABELS.waiting,
    progress: 0,
    errorMessage: null,
    completedAt: null,
    startedAt: null,
  };
  saveJob(reset);
  logHistoryEvent('job_retried', `Retrying ${existing.projectName} → ${getLanguageByCode(existing.targetLanguage).name}.`, 'info', existing.projectId, existing.id);
  kickWorker();
  return reset;
}

function updateJobStage(job: ProcessingJob, status: ProcessingJob['status'], customLabel?: string): ProcessingJob {
  const updated = saveJob({
    ...job,
    status,
    stageLabel: customLabel || STAGE_LABELS[status] || status,
    progress: calculateTargetProgress(status),
  });
  return updated;
}

function checkCancelled(jobId: string): void {
  if (cancelledJobIds.has(jobId)) {
    throw new Error('JOB_CANCELLED');
  }
}

export async function resolveActiveLogoFile(watermark: WatermarkSettings): Promise<{ path: string; width: number; height: number } | null> {
  if (!watermark.enabled) return null;

  const useCleaned = watermark.removeBackground !== false;

  if (watermark.logoMode === 'uploaded') {
    if (useCleaned && watermark.processedLogoFilename) {
      const cleaned = path.join(LOGOS_DIR, path.basename(watermark.processedLogoFilename));
      if (fs.existsSync(cleaned)) {
        const probed = await probeMedia(cleaned).catch(() => null);
        return {
          path: cleaned,
          width: probed?.width || watermark.logoWidth || 1000,
          height: probed?.height || watermark.logoHeight || 300,
        };
      }
    }
    if (watermark.logoFilename) {
      const candidate = path.join(LOGOS_DIR, path.basename(watermark.logoFilename));
      if (fs.existsSync(candidate)) {
        return {
          path: candidate,
          width: watermark.logoWidth || 1000,
          height: watermark.logoHeight || 300,
        };
      }
    }
  }

  if (watermark.logoMode === 'studio_preset') {
    const presetPath = path.join(PUBLIC_DIR, 'assets', 'aistudio', 'Jerry_Studio_Cinematic_Logo_09153e69.png');
    const cleanPresetPath = path.join(LOGOS_DIR, 'forever_studio_preset_clean.png');
    if (useCleaned) {
      if (!fs.existsSync(cleanPresetPath) && fs.existsSync(presetPath)) {
        const probed = await probeMedia(presetPath).catch(() => null);
        await createTransparentLogoPng({
          inputPath: presetPath,
          outPath: cleanPresetPath,
          sourceWidth: probed?.width || 2172,
          sourceHeight: probed?.height || 724,
          tolerance: watermark.bgTolerance ?? 30,
        });
      }
      if (fs.existsSync(cleanPresetPath)) {
        const probed = await probeMedia(cleanPresetPath).catch(() => null);
        return {
          path: cleanPresetPath,
          width: probed?.width || watermark.logoWidth || 1600,
          height: probed?.height || watermark.logoHeight || 500,
        };
      }
    }
    if (fs.existsSync(presetPath)) {
      return { path: presetPath, width: 2172, height: 724 };
    }
  }

  // Default temporary FOREVER transparent PNG wordmark rendered via FFmpeg
  const defaultWordmarkPath = path.join(LOGOS_DIR, 'forever_wordmark_default.png');
  if (!fs.existsSync(defaultWordmarkPath)) {
    const dims = await renderWordmarkLogoPng(defaultWordmarkPath);
    return { path: defaultWordmarkPath, width: dims.width, height: dims.height };
  }
  return { path: defaultWordmarkPath, width: 960, height: 220 };
}

async function processSingleJob(initialJob: ProcessingJob & { skipTts?: boolean }): Promise<void> {
  let job: ProcessingJob = {
    ...initialJob,
    startedAt: new Date().toISOString(),
  };
  const project = getProject(job.projectId);
  if (!project) {
    saveJob({
      ...job,
      status: 'failed',
      stageLabel: 'Failed',
      errorMessage: 'Original project no longer exists.',
    });
    return;
  }

  if (!fs.existsSync(project.sourcePath)) {
    saveJob({
      ...job,
      status: 'failed',
      stageLabel: 'Failed',
      errorMessage: `Source video file is missing on disk: ${project.sourceFilename}. Please re-import the video.`,
    });
    return;
  }

  const settings = getSettings();
  const langInfo = getLanguageByCode(job.targetLanguage);
  const jobTempDir = path.join(TEMP_DIR, job.id);
  fs.mkdirSync(jobTempDir, { recursive: true });

  const providerNotes: string[] = [];

  try {
    // 1. Extracting audio
    job = updateJobStage(job, 'extracting_audio');
    checkCancelled(job.id);
    const extractedWav = path.join(jobTempDir, 'source_16k.wav');
    if (project.hasAudio) {
      await extractAudioWav(project.sourcePath, extractedWav);
    }

    // 2. Transcribing (only if project has no segments yet)
    job = updateJobStage(job, 'transcribing');
    checkCancelled(job.id);
    let segments: TranscriptSegment[] = project.segments.map((s) => ({ ...s }));
    if (segments.length === 0) {
      if (!project.hasAudio) {
        throw new Error('This video has no audio track to transcribe. Add transcript segments manually or import a video with audio.');
      }
      const trRes = await executeTranscription({
        audioPath: extractedWav,
        hintLanguage: project.sourceLanguage || 'auto',
      });
      providerNotes.push(
        `STT: ${trRes.trace.providerName} (${trRes.trace.model})${trRes.trace.fallbackTriggered ? ` [fallback after ${trRes.trace.failedProviderName}]` : ''}`
      );
      segments = splitTranscriptIntoTimedSegments(trRes.data.fullText, project.durationSec || 12);
      // Persist completed transcript immediately so downstream failures never discard it
      saveProject({
        ...project,
        sourceLanguage: trRes.data.detectedLanguage,
        segments,
      });
    }

    // 3. Translating
    job = updateJobStage(job, 'translating');
    checkCancelled(job.id);
    const latestProject = getProject(project.id) || project;
    const existingLangMap = latestProject.translationsByLang?.[job.targetLanguage] || {};
    const needTranslation = segments.filter(
      (s) => !(existingLangMap[s.id] || (latestProject.activeTargetLanguage === job.targetLanguage ? s.translatedText : '')).trim()
    );

    let langMap: Record<string, string> = { ...existingLangMap };
    if (needTranslation.length > 0 && job.targetLanguage !== latestProject.sourceLanguage) {
      if (initialJob.skipTts) {
        for (const s of needTranslation) {
          langMap[s.id] = s.translatedText || s.sourceText;
        }
      } else {
        const transRes = await executeTranslation({
          segments: needTranslation,
          sourceLanguage: latestProject.sourceLanguage,
          targetLanguage: job.targetLanguage,
          style: latestProject.translationStyle || settings.defaultTranslationStyle,
          glossary: latestProject.glossary || settings.terminologyNotes,
        });
        providerNotes.push(
          `Translate: ${transRes.trace.providerName} (${transRes.trace.model})${transRes.trace.fallbackTriggered ? ` [fallback after ${transRes.trace.failedProviderName}]` : ''}`
        );
        langMap = { ...langMap, ...transRes.data };
      }
    }

    const localizedSegments: TranscriptSegment[] = segments.map((s) => ({
      ...s,
      translatedText:
        job.targetLanguage === latestProject.sourceLanguage
          ? s.sourceText
          : (langMap[s.id] || s.translatedText || s.sourceText).trim(),
    }));

    // Persist updated translation map without touching original media
    saveProject({
      ...latestProject,
      translationsByLang: {
        ...(latestProject.translationsByLang || {}),
        [job.targetLanguage]: Object.fromEntries(localizedSegments.map((s) => [s.id, s.translatedText])),
      },
      segments: latestProject.activeTargetLanguage === job.targetLanguage ? localizedSegments : latestProject.segments,
    });

    // 4. Generating neural voice via active AI TTS provider
    job = updateJobStage(job, 'generating_voice');
    checkCancelled(job.id);
    const segmentClips: Array<{ id: string; wavPath: string; startSec: number; endSec: number; audioDurationSec: number }> = [];
    let ttsTraceNote = '';

    if (!initialJob.skipTts) {
      for (const seg of localizedSegments) {
        checkCancelled(job.id);
        const spokenText = seg.translatedText.trim();
        if (!spokenText) continue;

        const speakerProfile = project.speakers.find((sp) => sp.id === seg.speaker);
        const voiceOption = getVoiceById(seg.voiceId || speakerProfile?.voiceId || job.voiceId);
        const wavHash = crypto
          .createHash('sha1')
          .update(`${job.projectId}:${job.targetLanguage}:${voiceOption.geminiVoice}:${spokenText}`)
          .digest('hex')
          .slice(0, 14);
        const segWavPath = path.join(AUDIO_DIR, `${wavHash}.wav`);

        if (!fs.existsSync(segWavPath)) {
          const ttsRes = await executeSpeechSynthesis({
            text: spokenText,
            voiceId: voiceOption.id,
            languageCode: job.targetLanguage,
            stylePrompt: speakerProfile?.style || 'Clear, natural studio dubbing narration.',
          });
          fs.writeFileSync(segWavPath, ttsRes.data);
          if (!ttsTraceNote) {
            ttsTraceNote = `TTS: ${ttsRes.trace.providerName} (${ttsRes.trace.model})${ttsRes.trace.fallbackTriggered ? ` [fallback after ${ttsRes.trace.failedProviderName}]` : ''}`;
          }
        }

        const segProbe = await probeMedia(segWavPath);
        segmentClips.push({
          id: seg.id,
          wavPath: segWavPath,
          startSec: seg.startSec,
          endSec: seg.endSec,
          audioDurationSec: Math.max(0.2, segProbe.durationSec),
        });
      }
      if (ttsTraceNote) providerNotes.push(ttsTraceNote);
    }

    // 5. Synchronizing audio & mixing with FFmpeg
    job = updateJobStage(job, 'synchronizing_audio');
    checkCancelled(job.id);
    const syncPlan = planAudioSynchronization(
      segmentClips.map((c) => ({
        id: c.id,
        startSec: c.startSec,
        endSec: c.endSec,
        audioDurationSec: c.audioDurationSec,
      })),
      project.durationSec || 12
    );

    const syncedSegments: TranscriptSegment[] = localizedSegments.map((seg) => {
      const plan = syncPlan.find((p) => p.id === seg.id);
      if (!plan) return seg;
      return {
        ...seg,
        startSec: plan.startSec,
        endSec: Math.max(seg.endSec, plan.endSec),
        audioDurationSec: plan.audioDurationSec,
        appliedTempo: plan.tempo,
      };
    });

    const mixedWavPath = path.join(jobTempDir, 'mixed_master.wav');
    await buildMixedAudioTrack({
      sourceVideoPath: project.sourcePath,
      sourceHasAudio: project.hasAudio,
      totalDurationSec: project.durationSec || 12,
      segmentClips: segmentClips.map((clip) => {
        const plan = syncPlan.find((p) => p.id === clip.id);
        return {
          wavPath: clip.wavPath,
          startSec: plan?.startSec ?? clip.startSec,
          tempo: plan?.tempo ?? 1,
        };
      }),
      audioMix: project.audioMix,
      outMixedWavPath: mixedWavPath,
      tempDir: jobTempDir,
    });

    // 6. Generate SRT, VTT, ASS subtitles & resolve container format
    const outDims = resolveOutputDimensions(project.width, project.height, job.resolution);
    const format: ExportFormat = job.format || settings.defaultVideoFormat || 'mp4';
    const subDirClean = job.outputSubdir ? sanitizeFilename(job.outputSubdir) : '';
    const outDir = subDirClean ? path.join(EXPORTS_DIR, subDirClean) : EXPORTS_DIR;
    const safeOutDir = isPathInside(EXPORTS_DIR, outDir) ? outDir : EXPORTS_DIR;
    fs.mkdirSync(safeOutDir, { recursive: true });

    const baseName = `${sanitizeFilename(project.name)}_${job.targetLanguage}_${Date.now().toString(36)}`;
    const srtPath = path.join(safeOutDir, `${baseName}.srt`);
    const vttPath = path.join(safeOutDir, `${baseName}.vtt`);
    const assPath = path.join(safeOutDir, `${baseName}.ass`);
    const outputVideoPath = path.join(safeOutDir, `${baseName}.${format}`);

    fs.writeFileSync(srtPath, generateSrt(syncedSegments, true), 'utf8');
    fs.writeFileSync(vttPath, generateVtt(syncedSegments, true), 'utf8');
    fs.writeFileSync(
      assPath,
      generateAss(syncedSegments, project.subtitleStyle, outDims.width, outDims.height, langInfo.fontHint, true),
      'utf8'
    );

    // 7. Rendering final video with FFmpeg (video + synced audio + subtitles + FOREVER watermark)
    job = updateJobStage(job, 'rendering_video');
    checkCancelled(job.id);
    const watermarkCfg: WatermarkSettings = {
      ...settings.watermark,
      enabled: job.watermarkEnabled,
    };
    let activeLogo = await resolveActiveLogoFile(watermarkCfg);
    if (activeLogo && (watermarkCfg.outlineEnabled || watermarkCfg.bgBoxEnabled)) {
      const styledPath = path.join(jobTempDir, 'styled_watermark.png');
      const styled = await renderStyledWatermarkPng({
        inputPath: activeLogo.path,
        outPath: styledPath,
        sourceWidth: activeLogo.width,
        sourceHeight: activeLogo.height,
        outlineEnabled: watermarkCfg.outlineEnabled,
        outlineWidthPx: watermarkCfg.outlineWidthPx,
        outlineColor: watermarkCfg.outlineColor,
        bgBoxEnabled: watermarkCfg.bgBoxEnabled,
        bgBoxColor: watermarkCfg.bgBoxColor,
        bgBoxOpacity: watermarkCfg.bgBoxOpacity,
        bgBoxPaddingPx: watermarkCfg.bgBoxPaddingPx,
        bgBoxRadiusPx: watermarkCfg.bgBoxRadiusPx,
      });
      activeLogo = styled;
    }

    await renderFinalMp4({
      sourceVideoPath: project.sourcePath,
      mixedAudioPath: mixedWavPath,
      outputMp4Path: outputVideoPath,
      outWidth: outDims.width,
      outHeight: outDims.height,
      targetFps: job.targetFps || (settings.preserveFrameRate ? project.fps || 30 : settings.defaultTargetFps || 30),
      format,
      quality: job.quality,
      videoBitrateKbps: job.videoBitrateKbps,
      audioBitrateKbps: job.audioBitrateKbps,
      subtitleMode: job.subtitleMode,
      assFilePath: job.subtitleMode === 'burned_in' ? assPath : null,
      watermark: watermarkCfg,
      logoFilePath: activeLogo?.path || null,
      logoNaturalWidth: activeLogo?.width || 960,
      logoNaturalHeight: activeLogo?.height || 220,
      durationSec: project.durationSec || 12,
    });

    // 8. Verifying output via FFprobe
    job = updateJobStage(job, 'verifying_output');
    checkCancelled(job.id);
    if (!fs.existsSync(outputVideoPath)) {
      throw new Error(`FFmpeg completed without producing the output ${format.toUpperCase()} file.`);
    }
    const verify = await probeMedia(outputVideoPath);
    if (!verify.hasVideo || !verify.hasAudio || verify.fileSizeBytes <= 1024) {
      throw new Error(
        `Output verification failed (video=${verify.hasVideo}, audio=${verify.hasAudio}, size=${verify.fileSizeBytes} bytes).`
      );
    }

    const relExportPath = path.relative(EXPORTS_DIR, outputVideoPath).split(path.sep).map(encodeURIComponent).join('/');
    const providerSummary = providerNotes.length > 0 ? providerNotes.join(' · ') : 'Local FFmpeg render';

    const output: ExportedOutput = {
      id: crypto.randomUUID(),
      projectId: project.id,
      projectName: project.name,
      jobId: job.id,
      language: job.targetLanguage,
      filename: path.basename(outputVideoPath),
      filePath: outputVideoPath,
      downloadUrl: `/api/exports/${relExportPath}`,
      srtPath,
      vttPath,
      assPath,
      durationSec: verify.durationSec,
      width: verify.width,
      height: verify.height,
      fps: verify.fps,
      fileSizeBytes: verify.fileSizeBytes,
      hasVideo: verify.hasVideo,
      hasAudio: verify.hasAudio,
      videoCodec: verify.videoCodec,
      audioCodec: verify.audioCodec,
      watermarkApplied: Boolean(watermarkCfg.enabled && activeLogo),
      subtitleMode: job.subtitleMode,
      verifiedByFfprobe: true,
      providerSummary,
      createdAt: new Date().toISOString(),
    };
    saveOutput(output);

    saveJob({
      ...job,
      status: 'completed',
      stageLabel: STAGE_LABELS.completed,
      progress: 100,
      outputId: output.id,
      providerTrace: providerSummary,
      errorMessage: null,
      completedAt: new Date().toISOString(),
    });

    saveProject({
      ...getProject(project.id)!,
      status: 'completed',
    });

    logHistoryEvent(
      'export_completed',
      `Exported verified ${format.toUpperCase()}: ${output.filename} (${verify.width}×${verify.height}, ${verify.durationSec}s, ${segmentClips.length} AI voice clip${segmentClips.length === 1 ? '' : 's'}).`,
      'success',
      project.id,
      job.id
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message === 'JOB_CANCELLED') {
      saveJob({
        ...job,
        status: 'cancelled',
        stageLabel: STAGE_LABELS.cancelled,
        errorMessage: 'Cancelled by user.',
      });
    } else {
      saveJob({
        ...job,
        status: 'failed',
        stageLabel: STAGE_LABELS.failed,
        errorMessage: message,
        providerTrace: providerNotes.length > 0 ? providerNotes.join(' · ') : null,
      });
      saveProject({
        ...getProject(project.id)!,
        status: 'failed',
      });
      logHistoryEvent('job_failed', `Job failed for ${project.name} (${langInfo.name}): ${message}`, 'error', project.id, job.id);
    }
  } finally {
    cancelledJobIds.delete(job.id);
    try {
      fs.rmSync(jobTempDir, { recursive: true, force: true });
    } catch {
      // non-fatal temp cleanup
    }
  }
}

export function kickWorker(): void {
  if (workerRunning || queuePaused) return;
  workerRunning = true;

  void (async () => {
    try {
      while (!queuePaused) {
        const waiting = listJobs()
          .filter((j) => j.status === 'waiting')
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        if (waiting.length === 0) break;
        await processSingleJob(waiting[0]);
      }
    } finally {
      workerRunning = false;
    }
  })();
}
