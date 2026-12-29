import type {
  AiConfigProfile,
  AiProviderApiFormat,
  AiProviderCategory,
  AiProviderConfig,
  AiRoutingSettings,
  AiTaskType,
  DashboardStats,
  ExportFormat,
  ExportQuality,
  ExportResolution,
  ExportedOutput,
  ProcessingJob,
  StoredLogoEntry,
  StudioProject,
  StudioSettings,
  SubtitleExportMode,
  SystemCapabilities,
  SystemDiagnostics,
  UploadDiagnosticError,
} from '../types/studio';

export interface HistoryEvent {
  id: string;
  projectId: string | null;
  jobId: string | null;
  eventType: string;
  message: string;
  level: 'info' | 'success' | 'warning' | 'error';
  createdAt: string;
}

export interface DashboardResponse {
  stats: DashboardStats;
  queuePaused: boolean;
  recentProjects: StudioProject[];
  recentOutputs: ExportedOutput[];
  activeJobList: ProcessingJob[];
}

export class StudioApiError extends Error {
  httpStatus?: number;
  code: string;
  details: string;
  suggestedSolution: string;

  constructor(info: UploadDiagnosticError) {
    super(info.message);
    this.httpStatus = info.httpStatus;
    this.code = info.code;
    this.details = info.details;
    this.suggestedSolution = info.suggestedSolution;
  }

  toDiagnostic(): UploadDiagnosticError {
    return {
      title: this.httpStatus ? `HTTP ${this.httpStatus} (${this.code})` : this.code,
      httpStatus: this.httpStatus,
      code: this.code,
      message: this.message,
      details: this.details,
      suggestedSolution: this.suggestedSolution,
    };
  }
}

export function buildNetworkDiagnosticError(err: unknown, context = 'API request'): StudioApiError {
  if (err instanceof StudioApiError) return err;
  const rawMsg = err instanceof Error ? err.message : String(err);
  return new StudioApiError({
    title: 'Backend Connection Error',
    code: 'NETWORK_UNREACHABLE',
    message: `${context} could not reach the FOREVER backend server.`,
    details: rawMsg || 'The network request was aborted or the local server was unreachable.',
    suggestedSolution:
      'Open Settings → Upload & System Diagnostics and click TEST CONNECTION to verify the backend server is running on port 3000.',
  });
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw buildNetworkDiagnosticError(err, url);
  }

  if (!res.ok) {
    let payload: {
      error?: string;
      code?: string;
      details?: string;
      suggestedSolution?: string;
    } = {};
    const rawText = await res.text();
    try {
      payload = JSON.parse(rawText) as typeof payload;
    } catch {
      payload = {
        error: rawText.trim().slice(0, 220) || `Server returned HTTP ${res.status} (${res.statusText || 'Error'}).`,
      };
    }

    const defaultSolution =
      res.status === 413
        ? 'The single request exceeded proxy body limits. Use the chunked upload queue (8 MB chunks) for large videos.'
        : res.status === 415
          ? 'Verify the file is MP4, MOV, MKV, AVI, WEBM, M4V, MP3, WAV, AAC, FLAC, or M4A.'
          : res.status === 502 || res.status === 504
            ? 'The backend server restarted or timed out. Run TEST CONNECTION in Settings and retry.'
            : 'Verify the backend server and input fields, then retry.';

    throw new StudioApiError({
      title: `HTTP ${res.status}`,
      httpStatus: res.status,
      code: payload.code || `HTTP_${res.status}`,
      message: payload.error || `Server error HTTP ${res.status} on ${url}.`,
      details: payload.details || rawText.slice(0, 240) || `HTTP status ${res.status}`,
      suggestedSolution: payload.suggestedSolution || defaultSolution,
    });
  }
  return (await res.json()) as T;
}

export const studioApi = {
  getCapabilities: () => request<SystemCapabilities>('/api/capabilities'),
  getDiagnostics: () => request<SystemDiagnostics>('/api/diagnostics'),
  pingUploads: () =>
    request<{
      ok: boolean;
      chunkSizeBytes: number;
      maxUploadBytes: number;
      diskFreeBytes: number;
      uploadsDirWritable: boolean;
    }>('/api/uploads/ping'),
  getDashboard: () => request<DashboardResponse>('/api/dashboard'),
  getProjects: () => request<{ projects: StudioProject[] }>('/api/projects'),
  getProject: (id: string) => request<{ project: StudioProject }>(`/api/projects/${encodeURIComponent(id)}`),

  // Chunked upload protocol
  initUpload: (body: { filename: string; fileSize: number; mimeType?: string; chunkSize?: number }) =>
    request<{
      uploadId: string;
      chunkSize: number;
      totalChunks: number;
      uploadedChunks: number[];
      status: string;
    }>('/api/uploads/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  getUploadStatus: (uploadId: string) =>
    request<{
      uploadId: string;
      filename: string;
      fileSize: number;
      chunkSize: number;
      totalChunks: number;
      uploadedChunks: number[];
      status: string;
      errorMessage: string | null;
      projectId: string | null;
    }>(`/api/uploads/${encodeURIComponent(uploadId)}/status`),
  completeUpload: (uploadId: string) =>
    request<{ ok: boolean; project: StudioProject }>(`/api/uploads/${encodeURIComponent(uploadId)}/complete`, {
      method: 'POST',
    }),
  cancelUpload: (uploadId: string) =>
    request<{ ok: boolean }>(`/api/uploads/${encodeURIComponent(uploadId)}`, { method: 'DELETE' }),

  importMedia: (files: File[]) => {
    const formData = new FormData();
    files.forEach((f) => formData.append('files', f));
    return request<{
      projects: StudioProject[];
      errors: Array<{ filename: string; error: string; code?: string; suggestedSolution?: string }>;
    }>('/api/projects/import', { method: 'POST', body: formData });
  },
  updateProject: (id: string, patch: Partial<StudioProject>) =>
    request<{ project: StudioProject }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  transcribeProject: (id: string, hintLanguage = 'auto') =>
    request<{ project: StudioProject; detectedLanguage: string; fullText: string }>(
      `/api/projects/${encodeURIComponent(id)}/transcribe`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hintLanguage }),
      }
    ),
  translateProject: (
    id: string,
    body: { targetLanguage: string; style?: StudioProject['translationStyle']; glossary?: string }
  ) =>
    request<{ project: StudioProject; translations: Record<string, string> }>(
      `/api/projects/${encodeURIComponent(id)}/translate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }
    ),
  previewVoice: (body: { text: string; voiceId: string; languageCode: string; style?: string }) =>
    request<{ mimeType: string; voiceName: string; languageName: string; audioBase64: string }>(
      '/api/voice/preview',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }
    ),
  previewMultiVoice: (turns: Array<{ speaker: string; text: string; voiceId: string; style?: string }>) =>
    request<{ mimeType: string; audioBase64: string }>('/api/voice/multi-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turns }),
    }),
  getJobs: () => request<{ jobs: ProcessingJob[]; queuePaused: boolean }>('/api/jobs'),
  enqueueJobs: (body: {
    projectId: string;
    targetLanguages: string[];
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
  }) =>
    request<{ jobs: ProcessingJob[] }>('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  enqueueBatch: (body: {
    projectIds: string[];
    targetLanguages: string[];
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
  }) =>
    request<{ jobs: ProcessingJob[] }>('/api/jobs/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  pauseQueue: () => request<{ queuePaused: boolean }>('/api/jobs/queue/pause', { method: 'POST' }),
  resumeQueue: () => request<{ queuePaused: boolean }>('/api/jobs/queue/resume', { method: 'POST' }),
  cancelJob: (id: string) =>
    request<{ job: ProcessingJob }>(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
  retryJob: (id: string) =>
    request<{ job: ProcessingJob }>(`/api/jobs/${encodeURIComponent(id)}/retry`, { method: 'POST' }),
  deleteJob: (id: string) =>
    request<{ ok: boolean }>(`/api/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getOutputs: () => request<{ outputs: ExportedOutput[] }>('/api/outputs'),
  deleteOutput: (id: string) =>
    request<{ ok: boolean }>(`/api/outputs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getHistory: () => request<{ events: HistoryEvent[] }>('/api/history'),

  // AI Mode & Provider Manager
  getAiSettings: () =>
    request<{
      routing: AiRoutingSettings;
      providers: AiProviderConfig[];
      profiles: AiConfigProfile[];
      tasks: Array<{ task: AiTaskType; label: string; description: string }>;
    }>('/api/ai/settings'),
  updateAiSettings: (routing: AiRoutingSettings) =>
    request<{ routing: AiRoutingSettings; providers: AiProviderConfig[]; profiles: AiConfigProfile[] }>(
      '/api/ai/settings',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(routing),
      }
    ),
  addAiProvider: (body: {
    name: string;
    category: AiProviderCategory;
    apiFormat: AiProviderApiFormat;
    isLocal: boolean;
    baseUrl: string;
    defaultModel: string;
    availableModels?: string[];
    capabilities: AiTaskType[];
    apiKey?: string;
    requiresApiKey?: boolean;
    organizationId?: string;
    customHeadersJson?: string;
    description?: string;
  }) =>
    request<{ provider: AiProviderConfig; providers: AiProviderConfig[] }>('/api/ai/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  updateAiProvider: (
    id: string,
    patch: Partial<{
      name: string;
      enabled: boolean;
      baseUrl: string;
      defaultModel: string;
      availableModels: string[];
      capabilities: AiTaskType[];
      organizationId: string;
      customHeadersJson: string;
      description: string;
      requiresApiKey: boolean;
      isLocal: boolean;
      apiKey: string;
      clearApiKey: boolean;
    }>
  ) =>
    request<{ provider: AiProviderConfig; providers: AiProviderConfig[] }>(
      `/api/ai/providers/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }
    ),
  deleteAiProvider: (id: string) =>
    request<{ ok: boolean; providers: AiProviderConfig[] }>(`/api/ai/providers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  testAiProvider: async (
    id: string
  ): Promise<{ ok: boolean; message: string; latencyMs: number; provider?: AiProviderConfig }> => {
    const res = await fetch(`/api/ai/providers/${encodeURIComponent(id)}/test`, { method: 'POST' });
    const json = (await res.json()) as {
      ok: boolean;
      message?: string;
      error?: string;
      latencyMs?: number;
      provider?: AiProviderConfig;
    };
    return {
      ok: Boolean(json.ok),
      message: json.message || json.error || `HTTP ${res.status}`,
      latencyMs: json.latencyMs ?? 0,
      provider: json.provider,
    };
  },
  refreshAiProviderModels: (id: string) =>
    request<{ models: string[]; provider: AiProviderConfig }>(
      `/api/ai/providers/${encodeURIComponent(id)}/models`,
      { method: 'POST' }
    ),
  saveAiProfile: (body: {
    name: string;
    description?: string;
    mode: AiRoutingSettings['mode'];
    tasks: AiRoutingSettings['tasks'];
  }) =>
    request<{ profile: AiConfigProfile; profiles: AiConfigProfile[] }>('/api/ai/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  applyAiProfile: (id: string) =>
    request<{ routing: AiRoutingSettings; providers: AiProviderConfig[]; profiles: AiConfigProfile[] }>(
      `/api/ai/profiles/${encodeURIComponent(id)}/apply`,
      { method: 'POST' }
    ),

  // Settings & Logos
  getSettings: () => request<{ settings: StudioSettings }>('/api/settings'),
  getLogoGallery: () => request<{ logos: StoredLogoEntry[] }>('/api/settings/logos'),
  updateSettings: (patch: Partial<StudioSettings>) =>
    request<{ settings: StudioSettings }>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  uploadLogo: (file: File) => {
    const formData = new FormData();
    formData.append('logo', file);
    return request<{ settings: StudioSettings }>('/api/settings/logo', {
      method: 'POST',
      body: formData,
    });
  },
  reprocessLogo: (body: { target?: 'active' | 'studio_preset'; tolerance?: number; removeBackground?: boolean }) =>
    request<{ settings: StudioSettings }>('/api/settings/logo/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  removeLogo: () => request<{ settings: StudioSettings }>('/api/settings/logo', { method: 'DELETE' }),
  cleanupTemp: () => request<{ ok: boolean; removed: number }>('/api/settings/cleanup-temp', { method: 'POST' }),
};
