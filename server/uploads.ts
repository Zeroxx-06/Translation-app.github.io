import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  CHUNKS_DIR,
  DATA_DIR,
  UPLOADS_DIR,
  deleteUploadSession,
  getSettings,
  getUploadSession,
  isPathInside,
  logHistoryEvent,
  saveProject,
  saveUploadSession,
  type UploadSessionRow,
} from './db.ts';
import { generateVideoThumbnail, probeMedia } from './ffmpeg.ts';
import { DEFAULT_SUBTITLE_STYLE } from '../src/data/catalog.ts';
import {
  formatBytes,
  isSupportedAudioExt,
  isSupportedVideoExt,
  sanitizeFilename,
} from '../src/utils/studioMath.ts';
import type { StudioProject } from '../src/types/studio.ts';

export const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB
export const MIN_CHUNK_SIZE = 256 * 1024; // 256 KB
export const MAX_CHUNK_SIZE = 16 * 1024 * 1024; // 16 MB
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB

export class UploadError extends Error {
  httpStatus: number;
  code: string;
  details: string;
  suggestedSolution: string;

  constructor(params: {
    httpStatus: number;
    code: string;
    message: string;
    details?: string;
    suggestedSolution: string;
  }) {
    super(params.message);
    this.httpStatus = params.httpStatus;
    this.code = params.code;
    this.details = params.details || params.message;
    this.suggestedSolution = params.suggestedSolution;
  }

  toJSON() {
    return {
      error: this.message,
      code: this.code,
      httpStatus: this.httpStatus,
      details: this.details,
      suggestedSolution: this.suggestedSolution,
    };
  }
}

export function getFreeDiskBytes(targetDir = DATA_DIR): { total: number; free: number } {
  try {
    const stats = fs.statfsSync(targetDir);
    return {
      total: Number(stats.blocks) * Number(stats.bsize),
      free: Number(stats.bfree) * Number(stats.bsize),
    };
  } catch {
    return { total: 0, free: 0 };
  }
}

export function isDirectoryWritable(dirPath: string): boolean {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const probeFile = path.join(dirPath, `.perm_${process.pid}_${Date.now()}.tmp`);
    fs.writeFileSync(probeFile, 'ok');
    fs.unlinkSync(probeFile);
    return true;
  } catch {
    return false;
  }
}

export async function createProjectFromMediaFile(params: {
  storedFilePath: string;
  storedFilename: string;
  originalFilename: string;
}): Promise<StudioProject> {
  const probe = await probeMedia(params.storedFilePath);
  if (!probe.hasVideo && !probe.hasAudio) {
    try {
      fs.unlinkSync(params.storedFilePath);
    } catch {
      // ignore
    }
    throw new UploadError({
      httpStatus: 422,
      code: 'CORRUPTED_MEDIA',
      message: `No video or audio streams found in "${params.originalFilename}".`,
      details: `FFprobe inspected the uploaded file (${formatBytes(probe.fileSizeBytes)}) and detected zero playable streams.`,
      suggestedSolution: 'Verify the file plays locally in VLC or re-encode it to H.264/AAC MP4 before uploading.',
    });
  }

  const settings = getSettings();
  const thumbName = `${path.basename(params.storedFilename, path.extname(params.storedFilename))}_thumb.jpg`;
  const thumbPath = path.join(UPLOADS_DIR, thumbName);
  let thumbnailUrl = '/src/assets/images/thumb_keynote_studio_1798555906846.jpg';
  if (probe.hasVideo) {
    const ok = await generateVideoThumbnail(params.storedFilePath, thumbPath);
    if (ok) {
      thumbnailUrl = `/api/media/upload/${encodeURIComponent(thumbName)}`;
    }
  }

  const now = new Date().toISOString();
  const baseTitle = path
    .basename(params.originalFilename, path.extname(params.originalFilename))
    .replace(/[_-]+/g, ' ')
    .trim();

  const project: StudioProject = {
    id: `proj-${crypto.randomUUID().slice(0, 8)}`,
    name: baseTitle || params.originalFilename,
    sourceFilename: params.originalFilename,
    sourcePath: params.storedFilePath,
    sourceMediaUrl: `/api/media/upload/${encodeURIComponent(params.storedFilename)}`,
    thumbnailUrl,
    durationSec: probe.durationSec || 0,
    width: probe.width || 1920,
    height: probe.height || 1080,
    fps: probe.fps || 30,
    fileSizeBytes: probe.fileSizeBytes,
    hasAudio: probe.hasAudio,
    videoCodec: probe.videoCodec,
    audioCodec: probe.audioCodec,
    sourceLanguage: settings.defaultSourceLanguage || 'en',
    targetLanguages: [...settings.defaultTargetLanguages],
    activeTargetLanguage: settings.defaultTargetLanguages[0] || 'ne',
    translationStyle: settings.defaultTranslationStyle,
    glossary: settings.terminologyNotes,
    status: 'waiting',
    segments: [],
    translationsByLang: {},
    speakers: [
      {
        id: 'Speaker 1',
        label: 'Primary Speaker',
        gender: 'female',
        voiceId: settings.defaultVoiceId,
        style: 'Natural, clear narration',
      },
    ],
    subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
    subtitleMode: settings.defaultSubtitleMode,
    audioMix: {
      mode: 'keep_music',
      originalVolume: 0.25,
      translatedVolume: 1.0,
      musicVolume: 0.45,
      ambientVolume: 0.3,
      duckingEnabled: true,
    },
    createdAt: now,
    updatedAt: now,
  };

  saveProject(project);
  logHistoryEvent(
    'media_imported',
    `Imported ${params.originalFilename} (${probe.width}×${probe.height}, ${probe.durationSec}s, ${probe.hasAudio ? 'audio ready' : 'no audio'}).`,
    'info',
    project.id
  );
  return project;
}

export function initUploadSession(params: {
  filename: string;
  fileSize: number;
  mimeType?: string;
  chunkSize?: number;
}): UploadSessionRow {
  const filename = path.basename((params.filename || '').trim());
  if (!filename) {
    throw new UploadError({
      httpStatus: 400,
      code: 'INVALID_FILENAME',
      message: 'Filename is required to start an upload session.',
      suggestedSolution: 'Select a valid video or audio file from your computer.',
    });
  }

  if (!isSupportedVideoExt(filename) && !isSupportedAudioExt(filename)) {
    throw new UploadError({
      httpStatus: 415,
      code: 'UNSUPPORTED_FORMAT',
      message: `Unsupported format (${path.extname(filename) || 'unknown'}) for "${filename}".`,
      details: 'FOREVER Translate Studio accepts MP4, MOV, MKV, AVI, WEBM, M4V videos and MP3, WAV, AAC, FLAC, M4A audio.',
      suggestedSolution: 'Choose one of the supported video or audio formats.',
    });
  }

  const fileSize = Number(params.fileSize);
  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    throw new UploadError({
      httpStatus: 400,
      code: 'EMPTY_FILE',
      message: `"${filename}" appears to be empty (0 bytes).`,
      suggestedSolution: 'Verify the file is not empty or locked by another application.',
    });
  }

  if (fileSize > MAX_UPLOAD_BYTES) {
    throw new UploadError({
      httpStatus: 413,
      code: 'FILE_TOO_LARGE',
      message: `"${filename}" (${formatBytes(fileSize)}) exceeds the ${formatBytes(MAX_UPLOAD_BYTES)} single-file limit.`,
      suggestedSolution: 'Compress or split the video below 10 GB before uploading.',
    });
  }

  if (!isDirectoryWritable(CHUNKS_DIR) || !isDirectoryWritable(UPLOADS_DIR)) {
    throw new UploadError({
      httpStatus: 500,
      code: 'STORAGE_NOT_WRITABLE',
      message: 'Upload storage directories are not writable.',
      details: `Verify write permissions for ${CHUNKS_DIR} and ${UPLOADS_DIR}.`,
      suggestedSolution: 'Run FOREVER Translate Studio in a writable folder or check folder security permissions.',
    });
  }

  const disk = getFreeDiskBytes(DATA_DIR);
  // Require at least 1.2x fileSize free (chunks + assembled copy briefly coexist)
  if (disk.free > 0 && disk.free < fileSize * 1.1) {
    throw new UploadError({
      httpStatus: 507,
      code: 'INSUFFICIENT_DISK_SPACE',
      message: `Not enough disk space for "${filename}" (${formatBytes(fileSize)}).`,
      details: `Available disk space is ${formatBytes(disk.free)}, which is insufficient for safe chunk assembly.`,
      suggestedSolution: 'Free disk space or clean temporary files in Settings before retrying.',
    });
  }

  const requestedChunk = Number(params.chunkSize || DEFAULT_CHUNK_SIZE);
  const chunkSize = Math.min(MAX_CHUNK_SIZE, Math.max(MIN_CHUNK_SIZE, Math.round(requestedChunk)));
  const totalChunks = Math.max(1, Math.ceil(fileSize / chunkSize));
  const uploadId = `upl_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const tempDir = path.join(CHUNKS_DIR, uploadId);
  fs.mkdirSync(tempDir, { recursive: true });

  const now = new Date().toISOString();
  return saveUploadSession({
    id: uploadId,
    filename,
    fileSize,
    mimeType: params.mimeType || 'application/octet-stream',
    chunkSize,
    totalChunks,
    uploadedChunks: [],
    status: 'uploading',
    errorMessage: null,
    tempDir,
    projectId: null,
    createdAt: now,
    updatedAt: now,
  });
}

export function saveUploadChunk(params: {
  uploadId: string;
  chunkIndex: number;
  data: Buffer;
}): { session: UploadSessionRow; receivedBytes: number } {
  const session = getUploadSession(params.uploadId);
  if (!session) {
    throw new UploadError({
      httpStatus: 404,
      code: 'SESSION_NOT_FOUND',
      message: `Upload session "${params.uploadId}" was not found or expired.`,
      suggestedSolution: 'Restart the upload from the Import queue.',
    });
  }
  if (session.status === 'cancelled') {
    throw new UploadError({
      httpStatus: 409,
      code: 'UPLOAD_CANCELLED',
      message: `Upload "${session.filename}" was cancelled.`,
      suggestedSolution: 'Remove or re-add the file to upload it again.',
    });
  }
  if (session.status === 'completed') {
    return { session, receivedBytes: params.data.length };
  }

  const idx = Number(params.chunkIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= session.totalChunks) {
    throw new UploadError({
      httpStatus: 400,
      code: 'INVALID_CHUNK_INDEX',
      message: `Chunk index ${params.chunkIndex} is out of range (expected 0..${session.totalChunks - 1}).`,
      suggestedSolution: 'Retry the upload so chunk indices align with the session.',
    });
  }

  if (!Buffer.isBuffer(params.data) || params.data.length === 0) {
    throw new UploadError({
      httpStatus: 400,
      code: 'EMPTY_CHUNK',
      message: `Received empty payload for chunk ${idx + 1}/${session.totalChunks}.`,
      suggestedSolution: 'Retry uploading the failed chunk.',
    });
  }

  const expectedMax = idx < session.totalChunks - 1
    ? session.chunkSize
    : session.fileSize - idx * session.chunkSize;
  if (params.data.length > Math.max(expectedMax, session.chunkSize) + 1024) {
    throw new UploadError({
      httpStatus: 413,
      code: 'CHUNK_TOO_LARGE',
      message: `Chunk ${idx + 1} (${formatBytes(params.data.length)}) exceeded expected size.`,
      suggestedSolution: 'Ensure client chunk size matches the initialized upload session.',
    });
  }

  if (!isPathInside(CHUNKS_DIR, session.tempDir)) {
    throw new UploadError({
      httpStatus: 403,
      code: 'INVALID_SESSION_PATH',
      message: 'Session storage directory failed path validation.',
      suggestedSolution: 'Create a new upload session.',
    });
  }
  fs.mkdirSync(session.tempDir, { recursive: true });
  const chunkPath = path.join(session.tempDir, `chunk_${String(idx).padStart(6, '0')}.part`);
  if (!isPathInside(session.tempDir, chunkPath)) {
    throw new UploadError({
      httpStatus: 403,
      code: 'INVALID_CHUNK_PATH',
      message: 'Chunk path validation failed.',
      suggestedSolution: 'Create a new upload session.',
    });
  }

  fs.writeFileSync(chunkPath, params.data);

  const chunkSet = new Set(session.uploadedChunks);
  chunkSet.add(idx);
  const updated = saveUploadSession({
    ...session,
    uploadedChunks: Array.from(chunkSet).sort((a, b) => a - b),
    status: 'uploading',
    errorMessage: null,
  });

  return { session: updated, receivedBytes: params.data.length };
}

export async function completeUploadSession(uploadId: string): Promise<{
  session: UploadSessionRow;
  project: StudioProject;
}> {
  const session = getUploadSession(uploadId);
  if (!session) {
    throw new UploadError({
      httpStatus: 404,
      code: 'SESSION_NOT_FOUND',
      message: `Upload session "${uploadId}" was not found.`,
      suggestedSolution: 'Re-select the file and upload again.',
    });
  }

  if (session.status === 'cancelled') {
    throw new UploadError({
      httpStatus: 409,
      code: 'UPLOAD_CANCELLED',
      message: `Upload "${session.filename}" was cancelled before completion.`,
      suggestedSolution: 'Re-add the file to upload again.',
    });
  }

  // Verify every chunk exists on disk
  const missing: number[] = [];
  for (let i = 0; i < session.totalChunks; i++) {
    const p = path.join(session.tempDir, `chunk_${String(i).padStart(6, '0')}.part`);
    if (!fs.existsSync(p)) {
      missing.push(i);
    }
  }
  if (missing.length > 0) {
    throw new UploadError({
      httpStatus: 422,
      code: 'MISSING_CHUNKS',
      message: `Cannot finalize "${session.filename}": ${missing.length} chunk(s) missing.`,
      details: `Missing chunk indices: ${missing.slice(0, 12).join(', ')}${missing.length > 12 ? '...' : ''}`,
      suggestedSolution: 'Resume the upload so the missing chunks are transferred automatically.',
    });
  }

  saveUploadSession({ ...session, status: 'assembling' });

  const ext = path.extname(session.filename).toLowerCase();
  const base = sanitizeFilename(path.basename(session.filename, ext));
  const storedFilename = `${base}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}${ext}`;
  const targetPath = path.join(UPLOADS_DIR, storedFilename);
  if (!isPathInside(UPLOADS_DIR, targetPath)) {
    throw new UploadError({
      httpStatus: 403,
      code: 'INVALID_OUTPUT_PATH',
      message: 'Destination upload path failed validation.',
      suggestedSolution: 'Rename the file using standard characters and retry.',
    });
  }

  try {
    // Stream chunks sequentially to targetPath (never loads the video into memory)
    await new Promise<void>((resolve, reject) => {
      const writeStream = fs.createWriteStream(targetPath);
      writeStream.on('error', reject);
      writeStream.on('finish', resolve);

      let index = 0;
      const writeNext = () => {
        if (index >= session.totalChunks) {
          writeStream.end();
          return;
        }
        const chunkPath = path.join(session.tempDir, `chunk_${String(index).padStart(6, '0')}.part`);
        index += 1;
        const readStream = fs.createReadStream(chunkPath);
        readStream.on('error', (err) => {
          writeStream.destroy();
          reject(err);
        });
        readStream.on('end', writeNext);
        readStream.pipe(writeStream, { end: false });
      };

      writeNext();
    });

    const stat = fs.statSync(targetPath);
    if (stat.size !== session.fileSize) {
      fs.unlinkSync(targetPath);
      throw new UploadError({
        httpStatus: 422,
        code: 'SIZE_MISMATCH',
        message: `Assembled file size (${formatBytes(stat.size)}) does not match original (${formatBytes(session.fileSize)}).`,
        suggestedSolution: 'Click Retry to re-upload and verify the file.',
      });
    }

    const project = await createProjectFromMediaFile({
      storedFilePath: targetPath,
      storedFilename,
      originalFilename: session.filename,
    });

    const completed = saveUploadSession({
      ...session,
      status: 'completed',
      projectId: project.id,
      errorMessage: null,
    });

    // Clean temporary chunk files after successful verification
    try {
      if (isPathInside(CHUNKS_DIR, session.tempDir) && fs.existsSync(session.tempDir)) {
        fs.rmSync(session.tempDir, { recursive: true, force: true });
      }
    } catch {
      // non-fatal cleanup
    }

    return { session: completed, project };
  } catch (err) {
    if (fs.existsSync(targetPath)) {
      try {
        fs.unlinkSync(targetPath);
      } catch {
        // ignore
      }
    }
    const message = err instanceof Error ? err.message : 'Failed to assemble uploaded video.';
    saveUploadSession({
      ...session,
      status: 'failed',
      errorMessage: message,
    });
    if (err instanceof UploadError) {
      throw err;
    }
    throw new UploadError({
      httpStatus: 500,
      code: 'ASSEMBLY_FAILED',
      message,
      suggestedSolution: 'Check disk space and retry the upload.',
    });
  }
}

export function cancelUploadSession(uploadId: string): boolean {
  const session = getUploadSession(uploadId);
  if (!session) return false;
  saveUploadSession({
    ...session,
    status: 'cancelled',
    errorMessage: 'Cancelled by user.',
  });
  try {
    if (isPathInside(CHUNKS_DIR, session.tempDir) && fs.existsSync(session.tempDir)) {
      fs.rmSync(session.tempDir, { recursive: true, force: true });
    }
  } catch {
    // ignore
  }
  deleteUploadSession(uploadId);
  return true;
}
