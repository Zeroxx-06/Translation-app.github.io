import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_STUDIO_SETTINGS,
  DEFAULT_SUBTITLE_STYLE,
} from '../src/data/catalog.ts';
import type {
  ExportedOutput,
  ProcessingJob,
  StudioProject,
  StudioSettings,
  TranscriptSegment,
} from '../src/types/studio.ts';

export const DATA_DIR = path.resolve(process.env.FOREVER_DATA_DIR || './data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const CHUNKS_DIR = path.join(DATA_DIR, 'chunks');
export const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
export const TEMP_DIR = path.join(DATA_DIR, 'temp');
export const LOGOS_DIR = path.join(DATA_DIR, 'logos');
export const SAMPLES_DIR = path.join(DATA_DIR, 'samples');
export const AUDIO_DIR = path.join(DATA_DIR, 'audio');
export const DB_PATH = path.join(DATA_DIR, 'forever_studio.db');
const VAULT_KEY_PATH = path.join(DATA_DIR, '.vault_key');

for (const dir of [DATA_DIR, UPLOADS_DIR, CHUNKS_DIR, EXPORTS_DIR, TEMP_DIR, LOGOS_DIR, SAMPLES_DIR, AUDIO_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export function isPathInside(baseDir: string, candidatePath: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  return resolvedCandidate === resolvedBase || resolvedCandidate.startsWith(resolvedBase + path.sep);
}

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS outputs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    job_id TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS history_events (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    job_id TEXT,
    event_type TEXT NOT NULL,
    message TEXT NOT NULL,
    level TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS upload_sessions (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    mime_type TEXT NOT NULL,
    chunk_size INTEGER NOT NULL,
    total_chunks INTEGER NOT NULL,
    uploaded_chunks_json TEXT NOT NULL,
    status TEXT NOT NULL,
    error_message TEXT,
    temp_dir TEXT NOT NULL,
    project_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_providers (
    id TEXT PRIMARY KEY,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_secrets (
    provider_id TEXT PRIMARY KEY,
    encrypted_blob TEXT NOT NULL,
    iv TEXT NOT NULL,
    auth_tag TEXT NOT NULL,
    masked_key TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_profiles (
    id TEXT PRIMARY KEY,
    data_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

function getVaultSecretKey(): Buffer {
  const envSecret = process.env.FOREVER_CREDENTIAL_SECRET;
  if (envSecret && envSecret.trim().length >= 8) {
    return crypto.createHash('sha256').update(envSecret.trim()).digest();
  }
  try {
    if (fs.existsSync(VAULT_KEY_PATH)) {
      const hex = fs.readFileSync(VAULT_KEY_PATH, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
  } catch {
    // regenerate below if unreadable
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(VAULT_KEY_PATH, key.toString('hex'), { mode: 0o600 });
  return key;
}

export function maskSecretKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function saveProviderSecret(providerId: string, apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    deleteProviderSecret(providerId);
    return '';
  }
  const key = getVaultSecretKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const masked = maskSecretKey(trimmed);
  const now = new Date().toISOString();

  db.prepare(
    'INSERT INTO ai_secrets (provider_id, encrypted_blob, iv, auth_tag, masked_key, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(provider_id) DO UPDATE SET encrypted_blob = excluded.encrypted_blob, iv = excluded.iv, auth_tag = excluded.auth_tag, masked_key = excluded.masked_key, updated_at = excluded.updated_at'
  ).run(providerId, encrypted.toString('base64'), iv.toString('base64'), tag.toString('base64'), masked, now);

  return masked;
}

export function getProviderSecret(providerId: string): string | null {
  const row = db
    .prepare('SELECT encrypted_blob, iv, auth_tag FROM ai_secrets WHERE provider_id = ?')
    .get(providerId) as { encrypted_blob: string; iv: string; auth_tag: string } | undefined;
  if (!row) return null;
  try {
    const key = getVaultSecretKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(row.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(row.auth_tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(row.encrypted_blob, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function getProviderSecretMeta(providerId: string): { hasKey: boolean; maskedKey: string | null } {
  const row = db
    .prepare('SELECT masked_key FROM ai_secrets WHERE provider_id = ?')
    .get(providerId) as { masked_key: string } | undefined;
  return row ? { hasKey: true, maskedKey: row.masked_key } : { hasKey: false, maskedKey: null };
}

export function deleteProviderSecret(providerId: string): void {
  db.prepare('DELETE FROM ai_secrets WHERE provider_id = ?').run(providerId);
}

export interface UploadSessionRow {
  id: string;
  filename: string;
  fileSize: number;
  mimeType: string;
  chunkSize: number;
  totalChunks: number;
  uploadedChunks: number[];
  status: 'uploading' | 'assembling' | 'completed' | 'cancelled' | 'failed';
  errorMessage: string | null;
  tempDir: string;
  projectId: string | null;
  createdAt: string;
  updatedAt: string;
}

export function saveUploadSession(session: UploadSessionRow): UploadSessionRow {
  const updated: UploadSessionRow = {
    ...session,
    updatedAt: new Date().toISOString(),
  };
  db.prepare(
    `INSERT INTO upload_sessions (id, filename, file_size, mime_type, chunk_size, total_chunks, uploaded_chunks_json, status, error_message, temp_dir, project_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       uploaded_chunks_json = excluded.uploaded_chunks_json,
       status = excluded.status,
       error_message = excluded.error_message,
       project_id = excluded.project_id,
       updated_at = excluded.updated_at`
  ).run(
    updated.id,
    updated.filename,
    updated.fileSize,
    updated.mimeType,
    updated.chunkSize,
    updated.totalChunks,
    JSON.stringify(updated.uploadedChunks),
    updated.status,
    updated.errorMessage,
    updated.tempDir,
    updated.projectId,
    updated.createdAt,
    updated.updatedAt
  );
  return updated;
}

export function getUploadSession(id: string): UploadSessionRow | null {
  const row = db
    .prepare(
      'SELECT id, filename, file_size, mime_type, chunk_size, total_chunks, uploaded_chunks_json, status, error_message, temp_dir, project_id, created_at, updated_at FROM upload_sessions WHERE id = ?'
    )
    .get(id) as
    | {
        id: string;
        filename: string;
        file_size: number;
        mime_type: string;
        chunk_size: number;
        total_chunks: number;
        uploaded_chunks_json: string;
        status: UploadSessionRow['status'];
        error_message: string | null;
        temp_dir: string;
        project_id: string | null;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;
  let chunks: number[] = [];
  try {
    chunks = JSON.parse(row.uploaded_chunks_json) as number[];
  } catch {
    chunks = [];
  }
  return {
    id: row.id,
    filename: row.filename,
    fileSize: row.file_size,
    mimeType: row.mime_type,
    chunkSize: row.chunk_size,
    totalChunks: row.total_chunks,
    uploadedChunks: chunks,
    status: row.status,
    errorMessage: row.error_message,
    tempDir: row.temp_dir,
    projectId: row.project_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function deleteUploadSession(id: string): void {
  db.prepare('DELETE FROM upload_sessions WHERE id = ?').run(id);
}

export interface HistoryEvent {
  id: string;
  projectId: string | null;
  jobId: string | null;
  eventType: string;
  message: string;
  level: 'info' | 'success' | 'warning' | 'error';
  createdAt: string;
}

export function logHistoryEvent(
  eventType: string,
  message: string,
  level: 'info' | 'success' | 'warning' | 'error' = 'info',
  projectId: string | null = null,
  jobId: string | null = null
): void {
  const stmt = db.prepare(
    'INSERT INTO history_events (id, project_id, job_id, event_type, message, level, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  stmt.run(crypto.randomUUID(), projectId, jobId, eventType, message, level, new Date().toISOString());
}

export function listHistoryEvents(limit = 120): HistoryEvent[] {
  const rows = db
    .prepare('SELECT id, project_id, job_id, event_type, message, level, created_at FROM history_events ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Array<{
      id: string;
      project_id: string | null;
      job_id: string | null;
      event_type: string;
      message: string;
      level: 'info' | 'success' | 'warning' | 'error';
      created_at: string;
    }>;
  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    jobId: r.job_id,
    eventType: r.event_type,
    message: r.message,
    level: r.level,
    createdAt: r.created_at,
  }));
}

export function getSettings(): StudioSettings {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('studio') as { value_json: string } | undefined;
  if (!row) {
    saveSettings(DEFAULT_STUDIO_SETTINGS);
    return DEFAULT_STUDIO_SETTINGS;
  }
  try {
    const parsed = JSON.parse(row.value_json) as Partial<StudioSettings>;
    return {
      ...DEFAULT_STUDIO_SETTINGS,
      ...parsed,
      watermark: {
        ...DEFAULT_STUDIO_SETTINGS.watermark,
        ...(parsed.watermark || {}),
      },
      watermarkPresets:
        Array.isArray(parsed.watermarkPresets) && parsed.watermarkPresets.length > 0
          ? parsed.watermarkPresets
          : DEFAULT_STUDIO_SETTINGS.watermarkPresets,
      exportPresets:
        Array.isArray(parsed.exportPresets) && parsed.exportPresets.length > 0
          ? parsed.exportPresets
          : DEFAULT_STUDIO_SETTINGS.exportPresets,
    };
  } catch {
    return DEFAULT_STUDIO_SETTINGS;
  }
}

export function saveSettings(settings: StudioSettings): StudioSettings {
  const now = new Date().toISOString();
  const stmt = db.prepare(
    'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
  );
  stmt.run('studio', JSON.stringify(settings), now);
  return settings;
}

export function listProjects(): StudioProject[] {
  const rows = db.prepare('SELECT data_json FROM projects ORDER BY updated_at DESC').all() as Array<{ data_json: string }>;
  return rows.map((r) => JSON.parse(r.data_json) as StudioProject);
}

export function getProject(id: string): StudioProject | null {
  const row = db.prepare('SELECT data_json FROM projects WHERE id = ?').get(id) as { data_json: string } | undefined;
  return row ? (JSON.parse(row.data_json) as StudioProject) : null;
}

export function saveProject(project: StudioProject): StudioProject {
  const updated: StudioProject = {
    ...project,
    updatedAt: new Date().toISOString(),
  };
  const stmt = db.prepare(
    'INSERT INTO projects (id, name, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, data_json = excluded.data_json, updated_at = excluded.updated_at'
  );
  stmt.run(updated.id, updated.name, JSON.stringify(updated), updated.createdAt, updated.updatedAt);
  return updated;
}

export function deleteProject(id: string): boolean {
  const res = db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function listJobs(): ProcessingJob[] {
  const rows = db.prepare('SELECT data_json FROM jobs ORDER BY created_at DESC').all() as Array<{ data_json: string }>;
  return rows.map((r) => JSON.parse(r.data_json) as ProcessingJob);
}

export function getJob(id: string): ProcessingJob | null {
  const row = db.prepare('SELECT data_json FROM jobs WHERE id = ?').get(id) as { data_json: string } | undefined;
  return row ? (JSON.parse(row.data_json) as ProcessingJob) : null;
}

export function saveJob(job: ProcessingJob): ProcessingJob {
  const updated: ProcessingJob = {
    ...job,
    updatedAt: new Date().toISOString(),
  };
  const stmt = db.prepare(
    'INSERT INTO jobs (id, project_id, status, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, data_json = excluded.data_json, updated_at = excluded.updated_at'
  );
  stmt.run(updated.id, updated.projectId, updated.status, JSON.stringify(updated), updated.createdAt, updated.updatedAt);
  return updated;
}

export function deleteJob(id: string): boolean {
  const res = db.prepare('DELETE FROM jobs WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function listOutputs(): ExportedOutput[] {
  const rows = db.prepare('SELECT data_json FROM outputs ORDER BY created_at DESC').all() as Array<{ data_json: string }>;
  return rows.map((r) => JSON.parse(r.data_json) as ExportedOutput);
}

export function getOutput(id: string): ExportedOutput | null {
  const row = db.prepare('SELECT data_json FROM outputs WHERE id = ?').get(id) as { data_json: string } | undefined;
  return row ? (JSON.parse(row.data_json) as ExportedOutput) : null;
}

export function saveOutput(output: ExportedOutput): ExportedOutput {
  const stmt = db.prepare(
    'INSERT INTO outputs (id, project_id, job_id, data_json, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json'
  );
  stmt.run(output.id, output.projectId, output.jobId, JSON.stringify(output), output.createdAt);
  return output;
}

export function deleteOutput(id: string): boolean {
  const existing = getOutput(id);
  if (existing) {
    for (const p of [existing.filePath, existing.srtPath, existing.vttPath, existing.assPath]) {
      if (p && isPathInside(EXPORTS_DIR, p) && fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }
  const res = db.prepare('DELETE FROM outputs WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function seedInitialProjects(sampleVideoPath: string, sampleStats: { durationSec: number; width: number; height: number; fps: number; fileSizeBytes: number }): void {
  const existingCount = (db.prepare('SELECT COUNT(*) as c FROM projects').get() as { c: number }).c;
  if (existingCount > 0) {
    return;
  }

  const now = new Date().toISOString();
  const sampleSegments: TranscriptSegment[] = [
    {
      id: 'seg-1',
      startSec: 0.4,
      endSec: 4.1,
      speaker: 'Speaker 1',
      sourceText: 'High above the clouds, the Himalayan ridge catches the first light of dawn.',
      translatedText: 'बादलहरूभन्दा माथि, हिमाली शृङ्खलाले बिहानको पहिलो किरण समेट्छ।',
    },
    {
      id: 'seg-2',
      startSec: 4.5,
      endSec: 8.2,
      speaker: 'Speaker 1',
      sourceText: 'Every valley holds a story shaped by wind, ice, and generations of quiet resilience.',
      translatedText: 'हरेक उपत्यकामा हावा, हिउँ र पुस्तौँको धैर्यले कोरिएको कथा लुकेको छ।',
    },
    {
      id: 'seg-3',
      startSec: 8.6,
      endSec: 11.7,
      speaker: 'Speaker 2',
      sourceText: 'With FOREVER Translate Studio, this film speaks every language without losing its soul.',
      translatedText: 'FOREVER Translate Studio मार्फत यो चलचित्र आफ्नो मूल भावना नगुमाई हरेक भाषामा बोल्छ।',
    },
  ];

  const projects: StudioProject[] = [
    {
      id: 'proj-himalaya-doc',
      name: 'Above the Annapurna Ridge',
      sourceFilename: 'forever_himalaya_sample.mp4',
      sourcePath: sampleVideoPath,
      sourceMediaUrl: '/api/media/sample/forever_himalaya_sample.mp4',
      thumbnailUrl: '/src/assets/images/thumb_himalaya_doc_1798555907691.jpg',
      durationSec: sampleStats.durationSec,
      width: sampleStats.width,
      height: sampleStats.height,
      fps: sampleStats.fps,
      fileSizeBytes: sampleStats.fileSizeBytes,
      hasAudio: true,
      videoCodec: 'h264',
      audioCodec: 'aac',
      sourceLanguage: 'en',
      targetLanguages: ['ne', 'hi', 'ja'],
      activeTargetLanguage: 'ne',
      translationStyle: 'documentary',
      glossary: 'Annapurna, Himalaya, FOREVER Translate Studio',
      status: 'waiting',
      segments: sampleSegments,
      translationsByLang: {
        ne: {
          'seg-1': 'बादलहरूभन्दा माथि, हिमाली शृङ्खलाले बिहानको पहिलो किरण समेट्छ।',
          'seg-2': 'हरेक उपत्यकामा हावा, हिउँ र पुस्तौँको धैर्यले कोरिएको कथा लुकेको छ।',
          'seg-3': 'FOREVER Translate Studio मार्फत यो चलचित्र आफ्नो मूल भावना नगुमाई हरेक भाषामा बोल्छ।',
        },
        hi: {
          'seg-1': 'बादलों से ऊपर, हिमालय की चोटियाँ सुबह की पहली किरण को थाम लेती हैं।',
          'seg-2': 'हर घाटी में हवा, बर्फ और पीढ़ियों के शांत धैर्य से गढ़ी एक कहानी बसती है।',
          'seg-3': 'FOREVER Translate Studio के साथ, यह फिल्म अपनी आत्मा खोए बिना हर भाषा में बोलती है।',
        },
        ja: {
          'seg-1': '雲のはるか上、ヒマラヤの稜線が夜明けの最初の光を受け止めます。',
          'seg-2': 'どの谷にも、風と氷、そして世代を超えた静かな強さが刻んだ物語があります。',
          'seg-3': 'FOREVER Translate Studioなら、魂を失うことなくあらゆる言語でこの映像を届けられます。',
        },
      },
      speakers: [
        { id: 'Speaker 1', label: 'Narrator (Male)', gender: 'male', voiceId: 'charon-narrator', style: 'Calm documentary narrator' },
        { id: 'Speaker 2', label: 'Host (Female)', gender: 'female', voiceId: 'kore-documentary', style: 'Warm clear host voice' },
      ],
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
      subtitleMode: 'burned_in',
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
      isSample: true,
    },
    {
      id: 'proj-keynote-studio',
      name: 'Studio Keynote — Designing Calm Tools',
      sourceFilename: 'forever_keynote_sample.mp4',
      sourcePath: sampleVideoPath,
      sourceMediaUrl: '/api/media/sample/forever_himalaya_sample.mp4',
      thumbnailUrl: '/src/assets/images/thumb_keynote_studio_1798555906846.jpg',
      durationSec: sampleStats.durationSec,
      width: sampleStats.width,
      height: sampleStats.height,
      fps: sampleStats.fps,
      fileSizeBytes: sampleStats.fileSizeBytes,
      hasAudio: true,
      videoCodec: 'h264',
      audioCodec: 'aac',
      sourceLanguage: 'en',
      targetLanguages: ['es', 'fr', 'de'],
      activeTargetLanguage: 'es',
      translationStyle: 'conversational',
      glossary: 'FOREVER, latency, timeline',
      status: 'waiting',
      segments: [
        {
          id: 'k-1',
          startSec: 0.5,
          endSec: 4.5,
          speaker: 'Speaker 1',
          sourceText: 'Great creative software disappears so your story can stay in focus.',
          translatedText: 'El gran software creativo desaparece para que tu historia sea el centro.',
        },
        {
          id: 'k-2',
          startSec: 5.0,
          endSec: 10.5,
          speaker: 'Speaker 1',
          sourceText: 'When every language feels native, global audiences connect immediately.',
          translatedText: 'Cuando cada idioma suena natural, las audiencias globales conectan al instante.',
        },
      ],
      translationsByLang: {
        es: {
          'k-1': 'El gran software creativo desaparece para que tu historia sea el centro.',
          'k-2': 'Cuando cada idioma suena natural, las audiencias globales conectan al instante.',
        },
      },
      speakers: [
        { id: 'Speaker 1', label: 'Founder (Male)', gender: 'male', voiceId: 'puck-conversational', style: 'Natural keynote delivery' },
      ],
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, fontFamily: 'DejaVu Sans' },
      subtitleMode: 'sidecar',
      audioMix: {
        mode: 'replace_dialogue',
        originalVolume: 0.15,
        translatedVolume: 1.0,
        musicVolume: 0.35,
        ambientVolume: 0.25,
        duckingEnabled: true,
      },
      createdAt: now,
      updatedAt: now,
      isSample: true,
    },
    {
      id: 'proj-kyoto-craft',
      name: 'Kyoto Ceramic Workshop',
      sourceFilename: 'forever_kyoto_sample.mp4',
      sourcePath: sampleVideoPath,
      sourceMediaUrl: '/api/media/sample/forever_himalaya_sample.mp4',
      thumbnailUrl: '/src/assets/images/thumb_kyoto_craft_1798555908297.jpg',
      durationSec: sampleStats.durationSec,
      width: sampleStats.width,
      height: sampleStats.height,
      fps: sampleStats.fps,
      fileSizeBytes: sampleStats.fileSizeBytes,
      hasAudio: true,
      videoCodec: 'h264',
      audioCodec: 'aac',
      sourceLanguage: 'en',
      targetLanguages: ['ja', 'ne'],
      activeTargetLanguage: 'ja',
      translationStyle: 'natural',
      glossary: 'Kyoto, stoneware, kiln',
      status: 'waiting',
      segments: [
        {
          id: 'c-1',
          startSec: 0.5,
          endSec: 5.5,
          speaker: 'Speaker 1',
          sourceText: 'In this quiet Kyoto workshop, clay remembers the warmth of every morning.',
          translatedText: 'この静かな京都の工房では、土が毎朝の温もりを記憶しています。',
        },
        {
          id: 'c-2',
          startSec: 6.0,
          endSec: 11.2,
          speaker: 'Speaker 1',
          sourceText: 'Patience is the tool that shapes the vessel long before the kiln is lit.',
          translatedText: '窯に火を入れるずっと前から、器を形作る道具は忍耐です。',
        },
      ],
      translationsByLang: {
        ja: {
          'c-1': 'この静かな京都の工房では、土が毎朝の温もりを記憶しています。',
          'c-2': '窯に火を入れるずっと前から、器を形作る道具は忍耐です。',
        },
      },
      speakers: [
        { id: 'Speaker 1', label: 'Master Artisan', gender: 'male', voiceId: 'fenrir-professional', style: 'Measured reflective tone' },
      ],
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, fontFamily: 'Unifont-JP' },
      subtitleMode: 'burned_in',
      audioMix: {
        mode: 'keep_ambient',
        originalVolume: 0.3,
        translatedVolume: 1.0,
        musicVolume: 0.3,
        ambientVolume: 0.5,
        duckingEnabled: true,
      },
      createdAt: now,
      updatedAt: now,
      isSample: true,
    },
    {
      id: 'proj-museum-light',
      name: 'Architecture of Twilight',
      sourceFilename: 'forever_museum_sample.mp4',
      sourcePath: sampleVideoPath,
      sourceMediaUrl: '/api/media/sample/forever_himalaya_sample.mp4',
      thumbnailUrl: '/src/assets/images/thumb_dubai_design_1798555908319.jpg',
      durationSec: sampleStats.durationSec,
      width: sampleStats.width,
      height: sampleStats.height,
      fps: sampleStats.fps,
      fileSizeBytes: sampleStats.fileSizeBytes,
      hasAudio: true,
      videoCodec: 'h264',
      audioCodec: 'aac',
      sourceLanguage: 'en',
      targetLanguages: ['ar', 'fr'],
      activeTargetLanguage: 'ar',
      translationStyle: 'formal',
      glossary: 'travertine, atrium, glass canopy',
      status: 'waiting',
      segments: [
        {
          id: 'm-1',
          startSec: 0.6,
          endSec: 6.0,
          speaker: 'Speaker 1',
          sourceText: 'Travertine stone softens the geometric shadow cast by the glass canopy at dusk.',
          translatedText: 'يلين حجر الترافرتين الظلال الهندسية التي يلقيها السقف الزجاجي عند الغسق.',
        },
      ],
      translationsByLang: {
        ar: {
          'm-1': 'يلين حجر الترافرتين الظلال الهندسية التي يلقيها السقف الزجاجي عند الغسق.',
        },
      },
      speakers: [
        { id: 'Speaker 1', label: 'Curator (Female)', gender: 'female', voiceId: 'zephyr-calm', style: 'Poised calm narration' },
      ],
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, fontFamily: 'Noto Kufi Arabic' },
      subtitleMode: 'burned_in',
      audioMix: {
        mode: 'mix_original',
        originalVolume: 0.35,
        translatedVolume: 1.0,
        musicVolume: 0.4,
        ambientVolume: 0.35,
        duckingEnabled: true,
      },
      createdAt: now,
      updatedAt: now,
      isSample: true,
    },
  ];

  for (const proj of projects) {
    saveProject(proj);
  }
  logHistoryEvent('studio_ready', 'Initialized FOREVER Translate Studio local SQLite library with 4 sample documentary projects.', 'info');
}
