import { STUDIO_VOICES, SUPPORTED_AUDIO_EXTENSIONS, SUPPORTED_VIDEO_EXTENSIONS } from '../data/catalog';
import { StudioApiError, studioApi } from './api';
import type { StudioProject, UploadDiagnosticError } from '../types/studio';

export const CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB

export type QueuedUploadStatus =
  | 'queued'
  | 'uploading'
  | 'paused'
  | 'assembling'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface UploadQueueItem {
  localId: string;
  file: File;
  filename: string;
  relativePath: string;
  extension: string;
  fileSize: number;
  uploadedBytes: number;
  percent: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  status: QueuedUploadStatus;
  uploadId: string | null;
  totalChunks: number;
  completedChunks: number[];
  projectId: string | null;
  error: UploadDiagnosticError | null;
}

export function isSupportedMediaFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  return [...SUPPORTED_VIDEO_EXTENSIONS, ...SUPPORTED_AUDIO_EXTENSIONS].some((ext) => lower.endsWith(ext));
}

export function getMediaFormatLabel(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx === -1) return 'MEDIA';
  return filename.slice(idx + 1).toUpperCase();
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 MB/s';
  if (bytesPerSec < 1024 * 1024) {
    return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  }
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '--';
  const rounded = Math.ceil(seconds);
  if (rounded < 60) return `${rounded}s left`;
  const m = Math.floor(rounded / 60);
  const s = rounded % 60;
  return `${m}m ${s}s left`;
}

export function computeUploadProgressMetrics(params: {
  uploadedBytes: number;
  totalBytes: number;
  elapsedMs: number;
}): { percent: number; speedBytesPerSec: number; etaSeconds: number | null } {
  const total = Math.max(1, params.totalBytes);
  const uploaded = Math.min(total, Math.max(0, params.uploadedBytes));
  const percent = Math.min(100, Math.round((uploaded / total) * 100));
  const sec = Math.max(0.15, params.elapsedMs / 1000);
  const speedBytesPerSec = uploaded > 0 ? uploaded / sec : 0;
  const remaining = Math.max(0, total - uploaded);
  const etaSeconds = speedBytesPerSec > 100 ? remaining / speedBytesPerSec : null;
  return { percent, speedBytesPerSec, etaSeconds };
}

/**
 * Recursively collects supported video & audio files when the user drops a folder onto the dropzone.
 */
export async function collectDroppedMediaFiles(dataTransfer: DataTransfer): Promise<Array<{ file: File; relativePath: string }>> {
  const results: Array<{ file: File; relativePath: string }> = [];

  const readEntry = async (entry: FileSystemEntry, prefix = ''): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => {
        (entry as FileSystemFileEntry).file(resolve, reject);
      });
      if (isSupportedMediaFile(file.name)) {
        results.push({ file, relativePath: prefix ? `${prefix}/${file.name}` : file.name });
      }
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      const readAll = async (): Promise<FileSystemEntry[]> => {
        const all: FileSystemEntry[] = [];
        while (true) {
          const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
          if (!batch.length) break;
          all.push(...batch);
        }
        return all;
      };
      const children = await readAll();
      for (const child of children) {
        await readEntry(child, prefix ? `${prefix}/${entry.name}` : entry.name);
      }
    }
  };

  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries = items
    .map((item) => (typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null))
    .filter((e): e is FileSystemEntry => Boolean(e));

  if (entries.length > 0) {
    for (const entry of entries) {
      await readEntry(entry);
    }
    return results;
  }

  for (const file of Array.from(dataTransfer.files || [])) {
    if (isSupportedMediaFile(file.name)) {
      results.push({
        file,
        relativePath: file.webkitRelativePath || file.name,
      });
    }
  }
  return results;
}

function uploadChunkWithXhr(params: {
  uploadId: string;
  chunkIndex: number;
  blob: Blob;
  signal: AbortSignal;
  onChunkProgress: (loadedBytes: number) => void;
}): Promise<{ uploadedChunks: number[] }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const url = `/api/uploads/${encodeURIComponent(params.uploadId)}/chunks/${params.chunkIndex}`;

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('Upload aborted', 'AbortError'));
    };
    if (params.signal.aborted) {
      onAbort();
      return;
    }
    params.signal.addEventListener('abort', onAbort, { once: true });

    xhr.open('PUT', url, true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        params.onChunkProgress(ev.loaded);
      }
    };

    xhr.onerror = () => {
      params.signal.removeEventListener('abort', onAbort);
      reject(
        new StudioApiError({
          title: 'Chunk Transfer Failed',
          code: 'CHUNK_NETWORK_ERROR',
          message: `Connection interrupted while sending chunk #${params.chunkIndex + 1}.`,
          details: 'The XMLHttpRequest upload failed due to a dropped connection or server restart.',
          suggestedSolution: 'Click Resume or Retry to continue from the last verified chunk.',
        })
      );
    };

    xhr.onload = () => {
      params.signal.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText) as { uploadedChunks: number[] };
          resolve(parsed);
        } catch {
          resolve({ uploadedChunks: [] });
        }
      } else {
        let parsedErr: { error?: string; code?: string; details?: string; suggestedSolution?: string } = {};
        try {
          parsedErr = JSON.parse(xhr.responseText) as typeof parsedErr;
        } catch {
          // ignore
        }
        reject(
          new StudioApiError({
            title: `HTTP ${xhr.status}`,
            httpStatus: xhr.status,
            code: parsedErr.code || `HTTP_${xhr.status}`,
            message: parsedErr.error || `Chunk #${params.chunkIndex + 1} rejected with HTTP ${xhr.status}.`,
            details: parsedErr.details || xhr.responseText.slice(0, 200),
            suggestedSolution:
              parsedErr.suggestedSolution || 'Verify server disk space and connection, then click Retry.',
          })
        );
      }
    };

    xhr.send(params.blob);
  });
}

export async function uploadFileInChunks(params: {
  item: UploadQueueItem;
  signal: AbortSignal;
  onPatch: (patch: Partial<UploadQueueItem>) => void;
}): Promise<StudioProject> {
  const { item, signal, onPatch } = params;
  const startedAt = Date.now();
  const desiredChunkSize = CHUNK_SIZE_BYTES;

  let uploadId = item.uploadId;
  let chunkSize = desiredChunkSize;
  let totalChunks = Math.max(1, Math.ceil(item.file.size / chunkSize));
  let completedSet = new Set<number>(item.completedChunks);

  // Resume existing session or initialize new session
  if (uploadId) {
    try {
      const status = await studioApi.getUploadStatus(uploadId);
      chunkSize = status.chunkSize;
      totalChunks = status.totalChunks;
      completedSet = new Set(status.uploadedChunks);
    } catch {
      uploadId = null;
      completedSet.clear();
    }
  }

  if (!uploadId) {
    const initRes = await studioApi.initUpload({
      filename: item.file.name,
      fileSize: item.file.size,
      mimeType: item.file.type || 'application/octet-stream',
      chunkSize: desiredChunkSize,
    });
    uploadId = initRes.uploadId;
    chunkSize = initRes.chunkSize;
    totalChunks = initRes.totalChunks;
    completedSet = new Set(initRes.uploadedChunks);
    onPatch({
      uploadId,
      totalChunks,
      completedChunks: Array.from(completedSet),
      status: 'uploading',
      error: null,
    });
  } else {
    onPatch({ status: 'uploading', error: null });
  }

  const calcCompletedBytes = () => {
    let sum = 0;
    for (const idx of completedSet) {
      const start = idx * chunkSize;
      const end = Math.min(item.file.size, start + chunkSize);
      sum += Math.max(0, end - start);
    }
    return sum;
  };

  for (let idx = 0; idx < totalChunks; idx++) {
    if (signal.aborted) {
      throw new DOMException('Paused or cancelled', 'AbortError');
    }
    if (completedSet.has(idx)) continue;

    const start = idx * chunkSize;
    const end = Math.min(item.file.size, start + chunkSize);
    const slice = item.file.slice(start, end);

    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await uploadChunkWithXhr({
          uploadId,
          chunkIndex: idx,
          blob: slice,
          signal,
          onChunkProgress: (loadedInChunk) => {
            const totalUploaded = Math.min(item.file.size, calcCompletedBytes() + loadedInChunk);
            const metrics = computeUploadProgressMetrics({
              uploadedBytes: totalUploaded,
              totalBytes: item.file.size,
              elapsedMs: Date.now() - startedAt,
            });
            onPatch({
              uploadedBytes: totalUploaded,
              percent: metrics.percent,
              speedBytesPerSec: metrics.speedBytesPerSec,
              etaSeconds: metrics.etaSeconds,
            });
          },
        });
        lastErr = null;
        break;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError' || signal.aborted) {
          throw err;
        }
        lastErr = err;
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, attempt * 600));
        }
      }
    }

    if (lastErr) {
      throw lastErr;
    }

    completedSet.add(idx);
    const completedBytes = calcCompletedBytes();
    const metrics = computeUploadProgressMetrics({
      uploadedBytes: completedBytes,
      totalBytes: item.file.size,
      elapsedMs: Date.now() - startedAt,
    });
    onPatch({
      uploadedBytes: completedBytes,
      percent: metrics.percent,
      speedBytesPerSec: metrics.speedBytesPerSec,
      etaSeconds: metrics.etaSeconds,
      completedChunks: Array.from(completedSet),
    });
  }

  onPatch({
    status: 'assembling',
    uploadedBytes: item.file.size,
    percent: 100,
    etaSeconds: 0,
  });

  const completed = await studioApi.completeUpload(uploadId);
  onPatch({
    status: 'completed',
    projectId: completed.project.id,
    uploadedBytes: item.file.size,
    percent: 100,
    speedBytesPerSec: 0,
    etaSeconds: 0,
    error: null,
  });
  return completed.project;
}

export function getUnusedCatalogSanity() {
  return STUDIO_VOICES.length;
}
