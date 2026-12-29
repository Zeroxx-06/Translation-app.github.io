import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  AUDIO_DIR,
  CHUNKS_DIR,
  DATA_DIR,
  EXPORTS_DIR,
  LOGOS_DIR,
  SAMPLES_DIR,
  TEMP_DIR,
  UPLOADS_DIR,
  db,
  deleteJob,
  deleteOutput,
  deleteProject,
  getJob,
  getOutput,
  getProject,
  getSettings,
  getUploadSession,
  isPathInside,
  listHistoryEvents,
  listJobs,
  listOutputs,
  listProjects,
  logHistoryEvent,
  saveProject,
  saveSettings,
  seedInitialProjects,
} from './server/db.ts';
import {
  checkBinaryVersion,
  extractAudioWav,
  generateSampleDocumentaryMp4,
  probeMedia,
  renderWordmarkLogoPng,
} from './server/ffmpeg.ts';
import { createTransparentLogoPng } from './server/logoProcessor.ts';
import {
  generateMultiSpeakerWav,
  isGeminiConfigured,
  splitTranscriptIntoTimedSegments,
} from './server/gemini.ts';
import {
  AI_TASK_LIST,
  applyAiProfile,
  createCustomAiProvider,
  deleteCustomAiProvider,
  executeSpeechSynthesis,
  executeTranscription,
  executeTranslation,
  fetchAiProviderModels,
  getAiRoutingSettings,
  listAiProfiles,
  listAiProviders,
  saveAiRoutingSettings,
  saveCustomAiProfile,
  testAiProviderConnection,
  updateAiProvider,
} from './server/aiProviders.ts';
import {
  DEFAULT_CHUNK_SIZE,
  MAX_UPLOAD_BYTES,
  UploadError,
  cancelUploadSession,
  completeUploadSession,
  createProjectFromMediaFile,
  getFreeDiskBytes,
  initUploadSession,
  isDirectoryWritable,
  saveUploadChunk,
} from './server/uploads.ts';
import {
  cancelJob,
  enqueueJob,
  isQueuePaused,
  kickWorker,
  retryJob,
  setQueuePaused,
} from './server/pipeline.ts';
import {
  DEFAULT_STUDIO_SETTINGS,
  getLanguageByCode,
  getVoiceById,
} from './src/data/catalog.ts';
import {
  expandBatchMatrix,
  generateAss,
  generateSrt,
  generateVtt,
  isSupportedAudioExt,
  isSupportedLogoExt,
  isSupportedVideoExt,
  sanitizeFilename,
} from './src/utils/studioMath.ts';
import type {
  AiRoutingSettings,
  ExportFormat,
  StoredLogoEntry,
  StudioProject,
  StudioSettings,
  WatermarkBlendMode,
  WatermarkPositionPreset,
} from './src/types/studio.ts';

const ALLOWED_BLEND_MODES = new Set<WatermarkBlendMode>([
  'normal',
  'overlay',
  'screen',
  'softlight',
  'multiply',
  'lighten',
]);
const ALLOWED_POSITION_PRESETS = new Set<WatermarkPositionPreset>([
  'top-right',
  'top-left',
  'bottom-right',
  'bottom-left',
  'center',
  'custom',
]);
const STUDIO_PRESET_SOURCE = path.resolve('./public/assets/aistudio/Jerry_Studio_Cinematic_Logo_09153e69.png');
const STUDIO_PRESET_CLEAN_NAME = 'forever_studio_preset_clean.png';

const PORT = Number(process.env.PORT || 3000);
const app = express();

// Explicit CORS & preflight headers for local / iframe / companion access
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Chunk-Index, X-Upload-Id');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.use(express.json({ limit: '10mb' }));

// Streaming disk storage via multer so large video files are never buffered in RAM
const mediaUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const base = sanitizeFilename(path.basename(file.originalname, ext));
      cb(null, `${base}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}${ext}`);
    },
  }),
  limits: {
    fileSize: 2 * 1024 * 1024 * 1024, // up to 2 GB local upload
  },
  fileFilter: (_req, file, cb) => {
    if (isSupportedVideoExt(file.originalname) || isSupportedAudioExt(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file format: ${path.extname(file.originalname)}. Supported video: MP4, MOV, MKV, AVI, WEBM, M4V. Audio: MP3, WAV, AAC, FLAC, M4A.`));
    }
  },
});

const logoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, LOGOS_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `forever_custom_logo_${Date.now().toString(36)}${ext}`);
    },
  }),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (isSupportedLogoExt(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported logo format. Use PNG, transparent PNG, JPG, JPEG, SVG, or WEBP.'));
    }
  },
});

function streamFileWithRanges(req: express.Request, res: express.Response, filePath: string, contentType: string): void {
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  const stat = fs.statSync(filePath);
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!match) {
      res.status(416).end();
      return;
    }
    const start = Number(match[1]);
    const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
    if (start >= stat.size || end < start) {
      res.status(416).end();
      return;
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': contentType,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

function getDiskSpace(): { total: number; free: number } {
  try {
    const stats = fs.statfsSync(DATA_DIR);
    return {
      total: Number(stats.blocks) * Number(stats.bsize),
      free: Number(stats.bfree) * Number(stats.bsize),
    };
  } catch {
    return { total: 0, free: 0 };
  }
}

// --- HEALTH, CAPABILITIES & DIAGNOSTICS ---
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'FOREVER Translate Studio', timestamp: new Date().toISOString() });
});

app.get('/api/diagnostics', async (_req, res) => {
  const [ffmpeg, ffprobe] = await Promise.all([
    checkBinaryVersion('ffmpeg', '-version'),
    checkBinaryVersion('ffprobe', '-version'),
  ]);
  const disk = getFreeDiskBytes(DATA_DIR);
  const uploadsDirWritable = isDirectoryWritable(UPLOADS_DIR) && isDirectoryWritable(CHUNKS_DIR);
  const exportsDirWritable = isDirectoryWritable(EXPORTS_DIR);

  let sqliteWritable = false;
  try {
    db.prepare('SELECT 1').get();
    sqliteWritable = true;
  } catch {
    sqliteWritable = false;
  }

  const providers = listAiProviders();
  const routing = getAiRoutingSettings();
  const aiConfiguredCount = providers.filter((p) => p.enabled && p.status === 'ready').length;
  const warnings: string[] = [];
  if (!ffmpeg.available) warnings.push('FFmpeg binary is missing from server PATH.');
  if (!ffprobe.available) warnings.push('FFprobe binary is missing from server PATH.');
  if (!uploadsDirWritable) warnings.push(`Uploads directory (${UPLOADS_DIR}) is not writable.`);
  if (!exportsDirWritable) warnings.push(`Exports directory (${EXPORTS_DIR}) is not writable.`);
  if (disk.free > 0 && disk.free < 200 * 1024 * 1024) warnings.push('Available disk space is below 200 MB.');
  if (aiConfiguredCount === 0) warnings.push('No AI provider is ready. Configure at least one API key in Settings → AI Mode & Providers.');

  res.json({
    ok: sqliteWritable && uploadsDirWritable && exportsDirWritable,
    readyToProcess: sqliteWritable && uploadsDirWritable && exportsDirWritable && ffmpeg.available && ffprobe.available,
    timestamp: new Date().toISOString(),
    backendReachable: true,
    apiHealthy: true,
    uploadEndpointHealthy: uploadsDirWritable,
    sqliteWritable,
    uploadsDirWritable,
    exportsDirWritable,
    ffmpegAvailable: ffmpeg.available,
    ffmpegVersion: ffmpeg.version,
    ffprobeAvailable: ffprobe.available,
    ffprobeVersion: ffprobe.version,
    diskFreeBytes: disk.free,
    diskTotalBytes: disk.total,
    chunkSizeBytes: DEFAULT_CHUNK_SIZE,
    maxUploadBytes: MAX_UPLOAD_BYTES,
    aiConfiguredCount,
    aiActiveMode: routing.mode,
    warnings,
  });
});

app.get('/api/capabilities', async (_req, res) => {
  const [ffmpeg, ffprobe, python, fasterWhisper, edgeTts] = await Promise.all([
    checkBinaryVersion('ffmpeg', '-version'),
    checkBinaryVersion('ffprobe', '-version'),
    checkBinaryVersion('python3', '--version'),
    checkBinaryVersion('faster-whisper', '--help'),
    checkBinaryVersion('edge-tts', '--version'),
  ]);
  const disk = getDiskSpace();
  const settings = getSettings();
  res.json({
    ffmpegAvailable: ffmpeg.available,
    ffmpegVersion: ffmpeg.version,
    ffprobeAvailable: ffprobe.available,
    geminiConfigured: isGeminiConfigured(),
    pythonAvailable: python.available,
    pythonVersion: python.version,
    fasterWhisperInstalled: fasterWhisper.available,
    edgeTtsInstalled: edgeTts.available,
    diskTotalBytes: disk.total,
    diskFreeBytes: disk.free,
    dataDir: DATA_DIR,
    exportsDir: EXPORTS_DIR,
    uploadsDir: UPLOADS_DIR,
    chunkSizeBytes: DEFAULT_CHUNK_SIZE,
    maxUploadBytes: MAX_UPLOAD_BYTES,
    activeLogoExists:
      settings.watermark.logoMode === 'uploaded' && Boolean(settings.watermark.logoFilename),
  });
});

app.get('/api/dashboard', (_req, res) => {
  const projects = listProjects();
  const jobs = listJobs();
  const outputs = listOutputs();
  const disk = getDiskSpace();
  const totalSeconds = outputs.reduce((acc, o) => acc + (o.durationSec || 0), 0);
  const activeJobs = jobs.filter((j) =>
    ['waiting', 'extracting_audio', 'transcribing', 'translating', 'generating_voice', 'synchronizing_audio', 'rendering_video', 'verifying_output'].includes(j.status)
  ).length;
  res.json({
    stats: {
      totalVideosProcessed: outputs.length,
      totalTranslatedMinutes: Number((totalSeconds / 60).toFixed(1)),
      totalProjects: projects.length,
      activeJobs,
      failedJobs: jobs.filter((j) => j.status === 'failed').length,
      totalExports: outputs.length,
      diskFreeBytes: disk.free,
      diskTotalBytes: disk.total,
    },
    queuePaused: isQueuePaused(),
    recentProjects: projects.slice(0, 6),
    recentOutputs: outputs.slice(0, 6),
    activeJobList: jobs.slice(0, 10),
  });
});

// --- MEDIA STREAMING ---
app.get('/api/media/sample/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const fullPath = path.join(SAMPLES_DIR, safeName);
  if (!isPathInside(SAMPLES_DIR, fullPath)) {
    res.status(403).json({ error: 'Forbidden path.' });
    return;
  }
  streamFileWithRanges(req, res, fullPath, 'video/mp4');
});

app.get('/api/media/upload/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const fullPath = path.join(UPLOADS_DIR, safeName);
  if (!isPathInside(UPLOADS_DIR, fullPath)) {
    res.status(403).json({ error: 'Forbidden path.' });
    return;
  }
  const ext = path.extname(safeName).toLowerCase();
  const mime =
    ext === '.jpg' || ext === '.jpeg'
      ? 'image/jpeg'
      : ext === '.webm'
        ? 'video/webm'
        : ext === '.mov'
          ? 'video/quicktime'
          : ext === '.mp3'
            ? 'audio/mpeg'
            : ext === '.wav'
              ? 'audio/wav'
              : 'video/mp4';
  streamFileWithRanges(req, res, fullPath, mime);
});

app.get('/api/media/logo/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const fullPath = path.join(LOGOS_DIR, safeName);
  if (!isPathInside(LOGOS_DIR, fullPath) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Logo not found.' });
    return;
  }
  const ext = path.extname(safeName).toLowerCase();
  const mime =
    ext === '.svg'
      ? 'image/svg+xml'
      : ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.webp'
          ? 'image/webp'
          : 'image/png';
  res.setHeader('Content-Type', mime);
  fs.createReadStream(fullPath).pipe(res);
});

app.get('/api/exports/*', (req, res) => {
  const relRaw = (req.params as Record<string, string>)[0] || '';
  const cleanedSegments = relRaw
    .split('/')
    .map((s) => decodeURIComponent(s))
    .filter((s) => s && s !== '.' && s !== '..');
  const fullPath = path.resolve(EXPORTS_DIR, ...cleanedSegments);
  if (!isPathInside(EXPORTS_DIR, fullPath) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.status(404).json({ error: 'Export file not found.' });
    return;
  }
  const safeName = path.basename(fullPath);
  const ext = path.extname(safeName).toLowerCase();
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  }
  const mime =
    ext === '.srt'
      ? 'application/x-subrip; charset=utf-8'
      : ext === '.vtt'
        ? 'text/vtt; charset=utf-8'
        : ext === '.ass'
          ? 'text/plain; charset=utf-8'
          : ext === '.mov'
            ? 'video/quicktime'
            : ext === '.mkv'
              ? 'video/x-matroska'
              : ext === '.webm'
                ? 'video/webm'
                : 'video/mp4';
  if (ext === '.mp4' || ext === '.mov' || ext === '.mkv' || ext === '.webm') {
    streamFileWithRanges(req, res, fullPath, mime);
  } else {
    res.setHeader('Content-Type', mime);
    fs.createReadStream(fullPath).pipe(res);
  }
});

// --- CHUNKED RESUMABLE VIDEO UPLOADS ---
app.get('/api/uploads/ping', (_req, res) => {
  const uploadsWritable = isDirectoryWritable(UPLOADS_DIR) && isDirectoryWritable(CHUNKS_DIR);
  const disk = getFreeDiskBytes(DATA_DIR);
  res.json({
    ok: uploadsWritable,
    chunkSizeBytes: DEFAULT_CHUNK_SIZE,
    maxUploadBytes: MAX_UPLOAD_BYTES,
    diskFreeBytes: disk.free,
    uploadsDirWritable: uploadsWritable,
  });
});

app.post('/api/uploads/init', (req, res) => {
  try {
    const body = req.body as {
      filename?: string;
      fileSize?: number;
      mimeType?: string;
      chunkSize?: number;
    };
    const session = initUploadSession({
      filename: body.filename || '',
      fileSize: Number(body.fileSize || 0),
      mimeType: body.mimeType,
      chunkSize: body.chunkSize,
    });
    res.status(201).json({
      uploadId: session.id,
      chunkSize: session.chunkSize,
      totalChunks: session.totalChunks,
      uploadedChunks: session.uploadedChunks,
      status: session.status,
    });
  } catch (err) {
    if (err instanceof UploadError) {
      res.status(err.httpStatus).json(err.toJSON());
      return;
    }
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Could not initialize upload session.',
      code: 'UPLOAD_INIT_FAILED',
      suggestedSolution: 'Verify file format and disk permissions, then retry.',
    });
  }
});

app.put(
  '/api/uploads/:uploadId/chunks/:chunkIndex',
  express.raw({ type: '*/*', limit: '16mb' }),
  (req, res) => {
    try {
      const uploadId = req.params.uploadId;
      const chunkIndex = Number(req.params.chunkIndex);
      const data = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
      const result = saveUploadChunk({ uploadId, chunkIndex, data });
      res.json({
        ok: true,
        uploadId,
        chunkIndex,
        receivedBytes: result.receivedBytes,
        uploadedChunks: result.session.uploadedChunks,
        totalChunks: result.session.totalChunks,
      });
    } catch (err) {
      if (err instanceof UploadError) {
        res.status(err.httpStatus).json(err.toJSON());
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to store uploaded chunk.',
        code: 'CHUNK_SAVE_FAILED',
        suggestedSolution: 'Retry the failed chunk or restart the upload.',
      });
    }
  }
);

app.post('/api/uploads/:uploadId/complete', async (req, res) => {
  try {
    const result = await completeUploadSession(req.params.uploadId);
    res.status(201).json({
      ok: true,
      session: result.session,
      project: result.project,
    });
  } catch (err) {
    if (err instanceof UploadError) {
      res.status(err.httpStatus).json(err.toJSON());
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to assemble and verify uploaded video.',
      code: 'UPLOAD_COMPLETE_FAILED',
      suggestedSolution: 'Verify the file is not corrupted and click Retry.',
    });
  }
});

app.get('/api/uploads/:uploadId/status', (req, res) => {
  const session = getUploadSession(req.params.uploadId);
  if (!session) {
    res.status(404).json({
      error: 'Upload session not found.',
      code: 'SESSION_NOT_FOUND',
      suggestedSolution: 'Start a fresh upload for this video.',
    });
    return;
  }
  res.json({
    uploadId: session.id,
    filename: session.filename,
    fileSize: session.fileSize,
    chunkSize: session.chunkSize,
    totalChunks: session.totalChunks,
    uploadedChunks: session.uploadedChunks,
    status: session.status,
    errorMessage: session.errorMessage,
    projectId: session.projectId,
  });
});

app.delete('/api/uploads/:uploadId', (req, res) => {
  const ok = cancelUploadSession(req.params.uploadId);
  res.json({ ok });
});

// --- PROJECTS ---
app.get('/api/projects', (_req, res) => {
  res.json({ projects: listProjects() });
});

app.get('/api/projects/:id', (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  res.json({ project });
});

app.post('/api/projects/import', mediaUpload.array('files', 25), async (req, res) => {
  const files = (req.files as Express.Multer.File[]) || [];
  if (files.length === 0) {
    res.status(400).json({
      error: 'Please select at least one supported video or audio file.',
      code: 'NO_FILES_RECEIVED',
      suggestedSolution: 'Select an MP4, MOV, MKV, AVI, WEBM, M4V, or audio file and retry.',
    });
    return;
  }

  const created: StudioProject[] = [];
  const errors: Array<{ filename: string; error: string; code?: string; suggestedSolution?: string }> = [];

  for (const file of files) {
    try {
      const project = await createProjectFromMediaFile({
        storedFilePath: file.path,
        storedFilename: file.filename,
        originalFilename: file.originalname,
      });
      created.push(project);
    } catch (err) {
      if (err instanceof UploadError) {
        errors.push({
          filename: file.originalname,
          error: err.message,
          code: err.code,
          suggestedSolution: err.suggestedSolution,
        });
      } else {
        errors.push({
          filename: file.originalname,
          error: err instanceof Error ? err.message : 'Failed to inspect media.',
          code: 'IMPORT_FAILED',
          suggestedSolution: 'Verify the file is a valid video or audio file.',
        });
      }
    }
  }

  res.status(created.length > 0 ? 201 : 400).json({ projects: created, errors });
});

app.patch('/api/projects/:id', (req, res) => {
  const existing = getProject(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const body = req.body as Partial<StudioProject>;
  const updated: StudioProject = {
    ...existing,
    name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name,
    sourceLanguage: typeof body.sourceLanguage === 'string' ? body.sourceLanguage : existing.sourceLanguage,
    targetLanguages: Array.isArray(body.targetLanguages) ? body.targetLanguages : existing.targetLanguages,
    activeTargetLanguage: typeof body.activeTargetLanguage === 'string' ? body.activeTargetLanguage : existing.activeTargetLanguage,
    translationStyle: body.translationStyle || existing.translationStyle,
    glossary: typeof body.glossary === 'string' ? body.glossary : existing.glossary,
    segments: Array.isArray(body.segments) ? body.segments : existing.segments,
    translationsByLang: body.translationsByLang || existing.translationsByLang,
    speakers: Array.isArray(body.speakers) ? body.speakers : existing.speakers,
    subtitleStyle: body.subtitleStyle ? { ...existing.subtitleStyle, ...body.subtitleStyle } : existing.subtitleStyle,
    subtitleMode: body.subtitleMode || existing.subtitleMode,
    audioMix: body.audioMix ? { ...existing.audioMix, ...body.audioMix } : existing.audioMix,
  };
  saveProject(updated);
  res.json({ project: updated });
});

app.delete('/api/projects/:id', (req, res) => {
  const ok = deleteProject(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  logHistoryEvent('project_deleted', `Deleted project ${req.params.id}.`, 'warning');
  res.json({ ok: true });
});

// --- AI TRANSCRIPTION / TRANSLATION / VOICE PREVIEW (MULTI-PROVIDER ROUTED) ---
app.post('/api/projects/:id/transcribe', async (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!project.hasAudio) {
    res.status(400).json({ error: 'This video has no audio track to transcribe.' });
    return;
  }
  const tmpWav = path.join(TEMP_DIR, `tr_${project.id}_${Date.now()}.wav`);
  try {
    await extractAudioWav(project.sourcePath, tmpWav);
    const { hintLanguage = 'auto' } = req.body as { hintLanguage?: string };
    const result = await executeTranscription({
      audioPath: tmpWav,
      hintLanguage,
    });
    const segments = splitTranscriptIntoTimedSegments(result.data.fullText, project.durationSec || 12);
    const updated = saveProject({
      ...project,
      sourceLanguage: result.data.detectedLanguage,
      segments,
    });
    logHistoryEvent(
      'transcribed',
      `Transcribed ${project.name} via ${result.trace.providerName} (${segments.length} segments, detected ${getLanguageByCode(result.data.detectedLanguage).name}).`,
      'success',
      project.id
    );
    res.json({
      project: updated,
      detectedLanguage: result.data.detectedLanguage,
      fullText: result.data.fullText,
      trace: result.trace,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Transcription failed.' });
  } finally {
    if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
  }
});

app.post('/api/projects/:id/translate', async (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const { targetLanguage, style, glossary } = req.body as {
    targetLanguage?: string;
    style?: StudioProject['translationStyle'];
    glossary?: string;
  };
  const lang = targetLanguage || project.activeTargetLanguage;
  if (!project.segments.length) {
    res.status(400).json({ error: 'Add or transcribe source segments before translating.' });
    return;
  }
  try {
    const result = await executeTranslation({
      segments: project.segments,
      sourceLanguage: project.sourceLanguage,
      targetLanguage: lang,
      style: style || project.translationStyle,
      glossary: glossary ?? project.glossary,
    });
    const map = result.data;
    const updatedSegments = project.segments.map((s) => ({
      ...s,
      translatedText: map[s.id] ?? s.translatedText,
    }));
    const updatedTargets = Array.from(new Set([...project.targetLanguages, lang]));
    const updated = saveProject({
      ...project,
      targetLanguages: updatedTargets,
      activeTargetLanguage: lang,
      translationStyle: style || project.translationStyle,
      glossary: glossary ?? project.glossary,
      segments: updatedSegments,
      translationsByLang: {
        ...(project.translationsByLang || {}),
        [lang]: map,
      },
    });
    logHistoryEvent(
      'translated',
      `Translated ${project.name} into ${getLanguageByCode(lang).name} via ${result.trace.providerName}.`,
      'success',
      project.id
    );
    res.json({ project: updated, translations: map, trace: result.trace });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Translation failed.' });
  }
});

app.post('/api/voice/preview', async (req, res) => {
  const { text, voiceId, languageCode, style } = req.body as {
    text?: string;
    voiceId?: string;
    languageCode?: string;
    style?: string;
  };
  if (!text || !text.trim()) {
    res.status(400).json({ error: 'Enter sample text to preview the neural voice.' });
    return;
  }
  try {
    const voice = getVoiceById(voiceId || 'kore-documentary');
    const lang = getLanguageByCode(languageCode || 'en');
    const result = await executeSpeechSynthesis({
      text: text.trim().slice(0, 500),
      voiceId: voice.id,
      languageCode: lang.code,
      stylePrompt: style || voice.style,
    });
    res.json({
      mimeType: 'audio/wav',
      voiceName: voice.name,
      languageName: lang.name,
      audioBase64: result.data.toString('base64'),
      trace: result.trace,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Voice preview synthesis failed.' });
  }
});

app.post('/api/voice/multi-preview', async (req, res) => {
  const { turns } = req.body as {
    turns?: Array<{ speaker: string; text: string; voiceId: string; style?: string }>;
  };
  if (!Array.isArray(turns) || turns.length === 0) {
    res.status(400).json({ error: 'Provide at least one speaker line.' });
    return;
  }
  if (!isGeminiConfigured()) {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured. Configure it in Settings > Secrets to preview multi-speaker dialogue.' });
    return;
  }
  try {
    const wav = await generateMultiSpeakerWav({
      turns: turns.slice(0, 6).map((t) => ({
        speaker: t.speaker,
        text: t.text,
        voice: getVoiceById(t.voiceId).geminiVoice,
        style: t.style,
      })),
    });
    res.json({ mimeType: 'audio/wav', audioBase64: wav.toString('base64') });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Multi-speaker synthesis failed.' });
  }
});

// --- SUBTITLE EXPORT ---
app.get('/api/projects/:id/subtitles/:format', (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const format = req.params.format.toLowerCase();
  const langCode = typeof req.query.lang === 'string' ? req.query.lang : project.activeTargetLanguage;
  const langMap = project.translationsByLang?.[langCode] || {};
  const segs = project.segments.map((s) => ({
    ...s,
    translatedText: langMap[s.id] ?? s.translatedText ?? s.sourceText,
  }));
  const langInfo = getLanguageByCode(langCode);
  const safeBase = `${sanitizeFilename(project.name)}_${langCode}`;

  if (format === 'srt') {
    res.setHeader('Content-Type', 'application/x-subrip; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.srt"`);
    res.send(generateSrt(segs, true));
  } else if (format === 'vtt') {
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.vtt"`);
    res.send(generateVtt(segs, true));
  } else if (format === 'ass') {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.ass"`);
    res.send(generateAss(segs, project.subtitleStyle, project.width || 1920, project.height || 1080, langInfo.fontHint, true));
  } else {
    res.status(400).json({ error: 'Supported subtitle formats: srt, vtt, ass.' });
  }
});

// --- JOBS & BATCH QUEUE ---
app.get('/api/jobs', (_req, res) => {
  res.json({ jobs: listJobs(), queuePaused: isQueuePaused() });
});

app.post('/api/jobs', (req, res) => {
  try {
    const body = req.body as {
      projectId: string;
      targetLanguages: string[];
      voiceId?: string;
      format?: ExportFormat;
      resolution?: 'source' | '720p' | '1080p' | '4k';
      quality?: 'high' | 'standard';
      videoBitrateKbps?: number;
      audioBitrateKbps?: number;
      targetFps?: number;
      outputSubdir?: string;
      subtitleMode?: 'burned_in' | 'sidecar' | 'none';
      watermarkEnabled?: boolean;
      skipTts?: boolean;
    };
    if (!body.projectId || !Array.isArray(body.targetLanguages) || body.targetLanguages.length === 0) {
      res.status(400).json({ error: 'Select a project and at least one target language.' });
      return;
    }
    const created = body.targetLanguages.map((lang) =>
      enqueueJob({
        projectId: body.projectId,
        targetLanguage: lang,
        voiceId: body.voiceId,
        format: body.format,
        resolution: body.resolution,
        quality: body.quality,
        videoBitrateKbps: body.videoBitrateKbps,
        audioBitrateKbps: body.audioBitrateKbps,
        targetFps: body.targetFps,
        outputSubdir: body.outputSubdir,
        subtitleMode: body.subtitleMode,
        watermarkEnabled: body.watermarkEnabled,
        skipTts: body.skipTts,
      })
    );
    res.status(201).json({ jobs: created });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create job.' });
  }
});

app.post('/api/jobs/batch', (req, res) => {
  try {
    const body = req.body as {
      projectIds: string[];
      targetLanguages: string[];
      voiceId?: string;
      format?: ExportFormat;
      resolution?: 'source' | '720p' | '1080p' | '4k';
      quality?: 'high' | 'standard';
      videoBitrateKbps?: number;
      audioBitrateKbps?: number;
      targetFps?: number;
      outputSubdir?: string;
      subtitleMode?: 'burned_in' | 'sidecar' | 'none';
      watermarkEnabled?: boolean;
      skipTts?: boolean;
    };
    if (!Array.isArray(body.projectIds) || !body.projectIds.length || !Array.isArray(body.targetLanguages) || !body.targetLanguages.length) {
      res.status(400).json({ error: 'Select at least one video and one target language for batch translation.' });
      return;
    }
    const matrix = expandBatchMatrix(body.projectIds, body.targetLanguages);
    const created = matrix.map((pair) =>
      enqueueJob({
        projectId: pair.projectId,
        targetLanguage: pair.targetLanguage,
        voiceId: body.voiceId,
        format: body.format,
        resolution: body.resolution,
        quality: body.quality,
        videoBitrateKbps: body.videoBitrateKbps,
        audioBitrateKbps: body.audioBitrateKbps,
        targetFps: body.targetFps,
        outputSubdir: body.outputSubdir,
        subtitleMode: body.subtitleMode,
        watermarkEnabled: body.watermarkEnabled,
        skipTts: body.skipTts,
      })
    );
    res.status(201).json({ jobs: created });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to enqueue batch.' });
  }
});

app.post('/api/jobs/queue/pause', (_req, res) => {
  setQueuePaused(true);
  res.json({ queuePaused: true });
});

app.post('/api/jobs/queue/resume', (_req, res) => {
  setQueuePaused(false);
  res.json({ queuePaused: false });
});

app.post('/api/jobs/:id/cancel', (req, res) => {
  const job = cancelJob(req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  res.json({ job });
});

app.post('/api/jobs/:id/retry', (req, res) => {
  try {
    const job = retryJob(req.params.id);
    res.json({ job });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Job not found.' });
  }
});

app.delete('/api/jobs/:id', (req, res) => {
  const existing = getJob(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  deleteJob(req.params.id);
  res.json({ ok: true });
});

// --- OUTPUTS ---
app.get('/api/outputs', (_req, res) => {
  res.json({ outputs: listOutputs() });
});

app.get('/api/outputs/:id/subtitle/:format', (req, res) => {
  const output = getOutput(req.params.id);
  if (!output) {
    res.status(404).json({ error: 'Export output not found.' });
    return;
  }
  const fmt = req.params.format.toLowerCase();
  const targetPath = fmt === 'srt' ? output.srtPath : fmt === 'vtt' ? output.vttPath : fmt === 'ass' ? output.assPath : null;
  if (!targetPath || !isPathInside(EXPORTS_DIR, targetPath) || !fs.existsSync(targetPath)) {
    res.status(404).json({ error: `${fmt.toUpperCase()} subtitle file is not available.` });
    return;
  }
  res.setHeader('Content-Disposition', `attachment; filename="${path.basename(targetPath)}"`);
  res.sendFile(targetPath);
});

app.delete('/api/outputs/:id', (req, res) => {
  const ok = deleteOutput(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Export not found.' });
    return;
  }
  res.json({ ok: true });
});

// --- HISTORY ---
app.get('/api/history', (_req, res) => {
  res.json({ events: listHistoryEvents(150) });
});

// --- AI MODE & PROVIDER MANAGER ---
app.get('/api/ai/settings', (_req, res) => {
  res.json({
    routing: getAiRoutingSettings(),
    providers: listAiProviders(),
    profiles: listAiProfiles(),
    tasks: AI_TASK_LIST,
  });
});

app.put('/api/ai/settings', (req, res) => {
  try {
    const next = saveAiRoutingSettings(req.body as AiRoutingSettings);
    logHistoryEvent('ai_routing_updated', `Updated AI Mode to ${next.mode}.`, 'info');
    res.json({
      routing: next,
      providers: listAiProviders(),
      profiles: listAiProfiles(),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid AI routing settings.' });
  }
});

app.post('/api/ai/providers', (req, res) => {
  try {
    const provider = createCustomAiProvider(req.body);
    res.status(201).json({ provider, providers: listAiProviders() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not add custom AI provider.' });
  }
});

app.patch('/api/ai/providers/:id', (req, res) => {
  try {
    const provider = updateAiProvider(req.params.id, req.body);
    res.json({ provider, providers: listAiProviders() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not update AI provider.' });
  }
});

app.delete('/api/ai/providers/:id', (req, res) => {
  try {
    const ok = deleteCustomAiProvider(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Provider not found.' });
      return;
    }
    res.json({ ok: true, providers: listAiProviders() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not delete AI provider.' });
  }
});

app.post('/api/ai/providers/:id/test', async (req, res) => {
  try {
    const result = await testAiProviderConnection(req.params.id);
    res.status(result.ok ? 200 : 422).json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Provider test failed.' });
  }
});

app.post('/api/ai/providers/:id/models', async (req, res) => {
  try {
    const result = await fetchAiProviderModels(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to refresh provider models.' });
  }
});

app.post('/api/ai/profiles', (req, res) => {
  try {
    const profile = saveCustomAiProfile(req.body);
    res.status(201).json({ profile, profiles: listAiProfiles() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save AI profile.' });
  }
});

app.post('/api/ai/profiles/:id/apply', (req, res) => {
  try {
    const routing = applyAiProfile(req.params.id);
    res.json({ routing, providers: listAiProviders(), profiles: listAiProfiles() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to apply AI profile.' });
  }
});

// --- SETTINGS & LOGO UPLOAD ---
app.get('/api/settings', (_req, res) => {
  res.json({ settings: getSettings() });
});

app.get('/api/settings/logos', async (_req, res) => {
  try {
    const entries: StoredLogoEntry[] = [];
    if (fs.existsSync(LOGOS_DIR)) {
      const files = fs
        .readdirSync(LOGOS_DIR)
        .filter((f) => f.startsWith('forever_custom_logo_') && !f.includes('_clean.'))
        .sort()
        .reverse();
      for (const fname of files.slice(0, 12)) {
        const full = path.join(LOGOS_DIR, fname);
        if (!isPathInside(LOGOS_DIR, full)) continue;
        const stat = fs.statSync(full);
        const ext = path.extname(fname);
        const cleanName = `${path.basename(fname, ext)}_clean.png`;
        const cleanFull = path.join(LOGOS_DIR, cleanName);
        const hasClean = fs.existsSync(cleanFull);
        const probed = await probeMedia(hasClean ? cleanFull : full).catch(() => null);
        entries.push({
          filename: fname,
          url: `/api/media/logo/${encodeURIComponent(fname)}`,
          cleanedUrl: hasClean ? `/api/media/logo/${encodeURIComponent(cleanName)}` : null,
          isClean: hasClean,
          sizeBytes: stat.size,
          width: probed?.width || 1000,
          height: probed?.height || 300,
          createdAt: stat.mtime.toISOString(),
        });
      }
    }
    res.json({ logos: entries });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list uploaded logos.' });
  }
});

app.put('/api/settings', (req, res) => {
  const current = getSettings();
  const body = req.body as Partial<StudioSettings>;
  const reqBlend = body.watermark?.blendMode;
  const blendMode: WatermarkBlendMode =
    reqBlend && ALLOWED_BLEND_MODES.has(reqBlend)
      ? reqBlend
      : current.watermark.blendMode || 'normal';
  const reqPos = body.watermark?.positionPreset;
  const positionPreset: WatermarkPositionPreset =
    reqPos && ALLOWED_POSITION_PRESETS.has(reqPos)
      ? reqPos
      : current.watermark.positionPreset || 'top-right';

  const merged: StudioSettings = {
    ...current,
    ...body,
    watermark: {
      ...current.watermark,
      ...(body.watermark || {}),
      widthPercent: Math.min(35, Math.max(2, Number(body.watermark?.widthPercent ?? current.watermark.widthPercent))),
      opacity: Math.min(1, Math.max(0, Number(body.watermark?.opacity ?? current.watermark.opacity))),
      marginInchesRef: Math.min(4, Math.max(0, Number(body.watermark?.marginInchesRef ?? current.watermark.marginInchesRef))),
      positionPreset,
      customXPercent: Math.min(100, Math.max(0, Number(body.watermark?.customXPercent ?? current.watermark.customXPercent ?? 80))),
      customYPercent: Math.min(100, Math.max(0, Number(body.watermark?.customYPercent ?? current.watermark.customYPercent ?? 10))),
      marginTopInches: Math.min(4, Math.max(0, Number(body.watermark?.marginTopInches ?? current.watermark.marginTopInches ?? 1.5))),
      marginRightInches: Math.min(4, Math.max(0, Number(body.watermark?.marginRightInches ?? current.watermark.marginRightInches ?? 1.5))),
      marginBottomInches: Math.min(4, Math.max(0, Number(body.watermark?.marginBottomInches ?? current.watermark.marginBottomInches ?? 1.5))),
      marginLeftInches: Math.min(4, Math.max(0, Number(body.watermark?.marginLeftInches ?? current.watermark.marginLeftInches ?? 1.5))),
      shadowOpacity: Math.min(1, Math.max(0.05, Number(body.watermark?.shadowOpacity ?? current.watermark.shadowOpacity ?? 0.45))),
      outlineWidthPx: Math.min(10, Math.max(1, Number(body.watermark?.outlineWidthPx ?? current.watermark.outlineWidthPx ?? 2))),
      bgBoxOpacity: Math.min(1, Math.max(0.05, Number(body.watermark?.bgBoxOpacity ?? current.watermark.bgBoxOpacity ?? 0.65))),
      bgBoxPaddingPx: Math.min(48, Math.max(2, Number(body.watermark?.bgBoxPaddingPx ?? current.watermark.bgBoxPaddingPx ?? 12))),
      bgBoxRadiusPx: Math.min(32, Math.max(0, Number(body.watermark?.bgBoxRadiusPx ?? current.watermark.bgBoxRadiusPx ?? 8))),
      applyByDefault:
        typeof body.watermark?.applyByDefault === 'boolean'
          ? body.watermark.applyByDefault
          : current.watermark.applyByDefault ?? true,
      removeBackground:
        typeof body.watermark?.removeBackground === 'boolean'
          ? body.watermark.removeBackground
          : current.watermark.removeBackground ?? true,
      bgTolerance: Math.min(85, Math.max(5, Number(body.watermark?.bgTolerance ?? current.watermark.bgTolerance ?? 30))),
      contrast: Math.min(2.5, Math.max(0.5, Number(body.watermark?.contrast ?? current.watermark.contrast ?? 1.0))),
      brightness: Math.min(1.8, Math.max(0.5, Number(body.watermark?.brightness ?? current.watermark.brightness ?? 1.0))),
      blendMode,
    },
  };
  saveSettings(merged);
  logHistoryEvent('settings_updated', 'Saved studio and watermark preferences.', 'info');
  res.json({ settings: merged });
});

app.post('/api/settings/logo', logoUpload.single('logo'), async (req, res) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Please select a PNG, JPG, JPEG, SVG, or WEBP logo file.' });
    return;
  }
  try {
    let naturalWidth = 1000;
    let naturalHeight = 300;
    let processedLogoFilename: string | null = null;
    let processedLogoUrl: string | null = null;
    const current = getSettings();
    const shouldRemoveBg = current.watermark.removeBackground !== false;
    const tolerance = Math.min(85, Math.max(5, Number(current.watermark.bgTolerance ?? 30)));
    const ext = path.extname(file.filename).toLowerCase();

    if (ext === '.svg') {
      const svgText = fs.readFileSync(file.path, 'utf8');
      const vbMatch = svgText.match(/viewBox=["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
      if (vbMatch) {
        naturalWidth = Number(vbMatch[1]) || naturalWidth;
        naturalHeight = Number(vbMatch[2]) || naturalHeight;
      }
    } else {
      const probed = await probeMedia(file.path);
      if (probed.width > 0 && probed.height > 0) {
        naturalWidth = probed.width;
        naturalHeight = probed.height;
      }
      if (shouldRemoveBg) {
        const cleanName = `${path.basename(file.filename, ext)}_clean.png`;
        const cleanPath = path.join(LOGOS_DIR, cleanName);
        const result = await createTransparentLogoPng({
          inputPath: file.path,
          outPath: cleanPath,
          sourceWidth: naturalWidth,
          sourceHeight: naturalHeight,
          tolerance,
        });
        processedLogoFilename = cleanName;
        processedLogoUrl = `/api/media/logo/${encodeURIComponent(cleanName)}?v=${Date.now()}`;
        naturalWidth = result.width;
        naturalHeight = result.height;
      }
    }

    const updated = saveSettings({
      ...current,
      watermark: {
        ...current.watermark,
        logoMode: 'uploaded',
        logoFilename: file.filename,
        logoUrl: `/api/media/logo/${encodeURIComponent(file.filename)}`,
        processedLogoFilename,
        processedLogoUrl,
        logoWidth: naturalWidth,
        logoHeight: naturalHeight,
      },
    });
    logHistoryEvent(
      'logo_uploaded',
      `Uploaded custom logo (${file.originalname}, ${naturalWidth}×${naturalHeight}${processedLogoFilename ? ', background removed' : ''}).`,
      'success'
    );
    res.json({ settings: updated });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to process uploaded logo.' });
  }
});

app.post('/api/settings/logo/process', async (req, res) => {
  try {
    const body = req.body as {
      target?: 'active' | 'studio_preset';
      tolerance?: number;
      removeBackground?: boolean;
    };
    const current = getSettings();
    const targetMode =
      body.target === 'studio_preset'
        ? 'studio_preset'
        : current.watermark.logoMode;
    const tolerance = Math.min(85, Math.max(5, Number(body.tolerance ?? current.watermark.bgTolerance ?? 30)));
    const removeBackground =
      typeof body.removeBackground === 'boolean'
        ? body.removeBackground
        : current.watermark.removeBackground !== false;

    if (targetMode === 'studio_preset') {
      if (!fs.existsSync(STUDIO_PRESET_SOURCE)) {
        res.status(404).json({ error: 'Attached studio graphic file was not found.' });
        return;
      }
      const probed = await probeMedia(STUDIO_PRESET_SOURCE);
      const srcW = probed.width || 2172;
      const srcH = probed.height || 724;
      let finalW = srcW;
      let finalH = srcH;
      let processedLogoFilename: string | null = null;
      let processedLogoUrl: string | null = null;

      if (removeBackground) {
        const cleanPath = path.join(LOGOS_DIR, STUDIO_PRESET_CLEAN_NAME);
        const result = await createTransparentLogoPng({
          inputPath: STUDIO_PRESET_SOURCE,
          outPath: cleanPath,
          sourceWidth: srcW,
          sourceHeight: srcH,
          tolerance,
        });
        processedLogoFilename = STUDIO_PRESET_CLEAN_NAME;
        processedLogoUrl = `/api/media/logo/${encodeURIComponent(STUDIO_PRESET_CLEAN_NAME)}?v=${Date.now()}`;
        finalW = result.width;
        finalH = result.height;
      }

      const updated = saveSettings({
        ...current,
        watermark: {
          ...current.watermark,
          logoMode: 'studio_preset',
          removeBackground,
          bgTolerance: tolerance,
          processedLogoFilename,
          processedLogoUrl,
          logoWidth: finalW,
          logoHeight: finalH,
        },
      });
      res.json({ settings: updated });
      return;
    }

    if (targetMode === 'uploaded' && current.watermark.logoFilename) {
      const origPath = path.join(LOGOS_DIR, path.basename(current.watermark.logoFilename));
      const ext = path.extname(origPath).toLowerCase();
      if (!isPathInside(LOGOS_DIR, origPath) || !fs.existsSync(origPath)) {
        res.status(404).json({ error: 'Original uploaded logo file not found.' });
        return;
      }
      if (ext === '.svg') {
        const updated = saveSettings({
          ...current,
          watermark: { ...current.watermark, removeBackground, bgTolerance: tolerance },
        });
        res.json({ settings: updated });
        return;
      }
      const probed = await probeMedia(origPath);
      const srcW = probed.width || current.watermark.logoWidth || 1000;
      const srcH = probed.height || current.watermark.logoHeight || 300;
      let finalW = srcW;
      let finalH = srcH;
      let processedLogoFilename: string | null = current.watermark.processedLogoFilename || null;
      let processedLogoUrl: string | null = current.watermark.processedLogoUrl || null;

      if (removeBackground) {
        const cleanName = `${path.basename(current.watermark.logoFilename, ext)}_clean.png`;
        const cleanPath = path.join(LOGOS_DIR, cleanName);
        const result = await createTransparentLogoPng({
          inputPath: origPath,
          outPath: cleanPath,
          sourceWidth: srcW,
          sourceHeight: srcH,
          tolerance,
        });
        processedLogoFilename = cleanName;
        processedLogoUrl = `/api/media/logo/${encodeURIComponent(cleanName)}?v=${Date.now()}`;
        finalW = result.width;
        finalH = result.height;
      }

      const updated = saveSettings({
        ...current,
        watermark: {
          ...current.watermark,
          removeBackground,
          bgTolerance: tolerance,
          processedLogoFilename,
          processedLogoUrl,
          logoWidth: finalW,
          logoHeight: finalH,
        },
      });
      res.json({ settings: updated });
      return;
    }

    const updated = saveSettings({
      ...current,
      watermark: { ...current.watermark, removeBackground, bgTolerance: tolerance },
    });
    res.json({ settings: updated });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to process logo background.' });
  }
});

app.delete('/api/settings/logo', (_req, res) => {
  const current = getSettings();
  for (const fname of [current.watermark.logoFilename, current.watermark.processedLogoFilename]) {
    if (!fname || fname === STUDIO_PRESET_CLEAN_NAME) continue;
    const oldPath = path.join(LOGOS_DIR, path.basename(fname));
    if (isPathInside(LOGOS_DIR, oldPath) && fs.existsSync(oldPath)) {
      try {
        fs.unlinkSync(oldPath);
      } catch {
        // ignore cleanup issue
      }
    }
  }
  const updated = saveSettings({
    ...current,
    watermark: {
      ...DEFAULT_STUDIO_SETTINGS.watermark,
      enabled: current.watermark.enabled,
      widthPercent: current.watermark.widthPercent,
      opacity: current.watermark.opacity,
      marginInchesRef: current.watermark.marginInchesRef,
      applyByDefault: current.watermark.applyByDefault,
      contrast: current.watermark.contrast,
      brightness: current.watermark.brightness,
      blendMode: current.watermark.blendMode,
      removeBackground: current.watermark.removeBackground,
      bgTolerance: current.watermark.bgTolerance,
      logoMode: 'wordmark',
      logoFilename: null,
      logoUrl: null,
      processedLogoFilename: null,
      processedLogoUrl: null,
      logoWidth: 960,
      logoHeight: 220,
    },
  });
  logHistoryEvent('logo_removed', 'Removed custom logo and reverted to temporary FOREVER wordmark.', 'info');
  res.json({ settings: updated });
});

app.post('/api/settings/cleanup-temp', (_req, res) => {
  let removed = 0;
  for (const dir of [TEMP_DIR, AUDIO_DIR]) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      const target = path.join(dir, entry);
      if (isPathInside(dir, target)) {
        try {
          fs.rmSync(target, { recursive: true, force: true });
          removed += 1;
        } catch {
          // ignore busy file
        }
      }
    }
  }
  logHistoryEvent('temp_cleaned', `Cleaned ${removed} temporary cache items.`, 'info');
  res.json({ ok: true, removed });
});

// Structured Express JSON error handler for multer / uploads / validation
app.use((err: Error & { code?: string; status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof UploadError) {
    res.status(err.httpStatus).json(err.toJSON());
    return;
  }
  if (err.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({
      error: 'Uploaded file exceeds the single-request size limit.',
      code: 'LIMIT_FILE_SIZE',
      details: err.message,
      suggestedSolution: 'Use the chunked upload queue on Video Import for large videos.',
    });
    return;
  }
  const status = err.status && err.status >= 400 ? err.status : 400;
  res.status(status).json({
    error: err.message || 'Server error while handling the request.',
    code: err.code || 'BAD_REQUEST',
    details: err.message,
    suggestedSolution: 'Verify your input file/settings and run Connection Diagnostics in Settings.',
  });
});

async function bootstrapMedia(): Promise<void> {
  // Ensure default FOREVER wordmark transparent PNG exists
  const defaultWordmark = path.join(LOGOS_DIR, 'forever_wordmark_default.png');
  if (!fs.existsSync(defaultWordmark)) {
    try {
      await renderWordmarkLogoPng(defaultWordmark);
    } catch (err) {
      console.warn('Could not pre-render wordmark PNG:', err instanceof Error ? err.message : err);
    }
  }

  // Pre-process attached studio graphic to strip opaque checkerboard into true transparency
  const cleanPresetPath = path.join(LOGOS_DIR, STUDIO_PRESET_CLEAN_NAME);
  if (!fs.existsSync(cleanPresetPath) && fs.existsSync(STUDIO_PRESET_SOURCE)) {
    try {
      const probed = await probeMedia(STUDIO_PRESET_SOURCE);
      await createTransparentLogoPng({
        inputPath: STUDIO_PRESET_SOURCE,
        outPath: cleanPresetPath,
        sourceWidth: probed.width || 2172,
        sourceHeight: probed.height || 724,
        tolerance: 30,
      });
    } catch (err) {
      console.warn('Could not pre-process attached studio logo:', err instanceof Error ? err.message : err);
    }
  }

  // Ensure real playable sample MP4 exists and is valid (regenerate if corrupted/truncated)
  const sampleMp4 = path.join(SAMPLES_DIR, 'forever_himalaya_sample.mp4');
  const heroStill = path.resolve('./src/assets/images/thumb_himalaya_doc_1798555907691.jpg');
  let sampleValid = false;
  if (fs.existsSync(sampleMp4)) {
    try {
      const check = await probeMedia(sampleMp4);
      sampleValid = check.hasVideo && check.durationSec > 1;
    } catch {
      sampleValid = false;
    }
  }
  if (!sampleValid) {
    try {
      await generateSampleDocumentaryMp4(sampleMp4, heroStill);
    } catch (err) {
      console.warn('Could not generate sample MP4:', err instanceof Error ? err.message : err);
    }
  }

  let sampleStats = { durationSec: 12, width: 1280, height: 720, fps: 30, fileSizeBytes: 0 };
  if (fs.existsSync(sampleMp4)) {
    try {
      const p = await probeMedia(sampleMp4);
      sampleStats = {
        durationSec: p.durationSec || 12,
        width: p.width || 1280,
        height: p.height || 720,
        fps: p.fps || 30,
        fileSizeBytes: p.fileSizeBytes,
      };
    } catch {
      // use defaults
    }
  }
  seedInitialProjects(sampleMp4, sampleStats);
  // Resume any waiting jobs from prior restart
  kickWorker();
}

async function startServer(): Promise<void> {
  await bootstrapMedia();

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve('./dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`FOREVER Translate Studio running on http://localhost:${PORT}`);
  });
  // Prevent Node HTTP socket timeouts during large uploads and long video renders
  server.requestTimeout = 0;
  server.headersTimeout = 120000;
  server.keepAliveTimeout = 65000;
}

void startServer();
