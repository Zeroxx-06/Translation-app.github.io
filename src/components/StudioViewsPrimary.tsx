import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FolderOpen,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  STAGE_LABELS,
  STUDIO_LANGUAGES,
  STUDIO_VOICES,
  SUPPORTED_AUDIO_EXTENSIONS,
  SUPPORTED_VIDEO_EXTENSIONS,
  getLanguageByCode,
} from '../data/catalog';
import { formatBytes, formatTimecode } from '../utils/studioMath';
import { StudioApiError, buildNetworkDiagnosticError, studioApi } from '../utils/api';
import {
  collectDroppedMediaFiles,
  formatEta,
  formatSpeed,
  getMediaFormatLabel,
  isSupportedMediaFile,
  uploadFileInChunks,
  type UploadQueueItem,
} from '../utils/uploadManager';
import type {
  DashboardStats,
  ExportFormat,
  ExportQuality,
  ExportResolution,
  ExportedOutput,
  PageId,
  ProcessingJob,
  StudioProject,
  StudioSettings,
  SubtitleExportMode,
} from '../types/studio';

interface SharedToast {
  (msg: string, tone?: 'info' | 'success' | 'error'): void;
}

function StatusText({ status, label }: { status: string; label?: string }) {
  const color =
    status === 'completed'
      ? 'text-[#B7F36B]'
      : status === 'failed'
        ? 'text-red-400'
        : status === 'cancelled' || status === 'paused'
          ? 'text-amber-300'
          : status === 'waiting'
            ? 'text-[#A0A7B4]'
            : 'text-white';
  return (
    <span className={`text-xs font-medium ${color}`}>
      {label || STAGE_LABELS[status] || status}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 1. HOME                                    */
/* -------------------------------------------------------------------------- */
export function HomeView({
  stats,
  projects,
  jobs,
  outputs,
  geminiConfigured,
  onNavigate,
  onSelectProject,
}: {
  stats: DashboardStats;
  projects: StudioProject[];
  jobs: ProcessingJob[];
  outputs: ExportedOutput[];
  geminiConfigured: boolean;
  onNavigate: (page: PageId) => void;
  onSelectProject: (id: string, nextPage?: PageId) => void;
}) {
  const activeJobs = jobs.filter((j) =>
    ['waiting', 'extracting_audio', 'transcribing', 'translating', 'generating_voice', 'synchronizing_audio', 'rendering_video', 'verifying_output'].includes(j.status)
  );

  return (
    <div className="space-y-8">
      {/* Focal Hero Banner */}
      <section className="panel-hairline rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-3">
            <p className="text-xs text-[#A0A7B4]">FOREVER Translate Studio</p>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-[1.12] max-w-xl">
              One Video. Every Language. Forever.
            </h1>
            <p className="text-sm sm:text-base text-[#A0A7B4] max-w-xl leading-relaxed">
              Import videos or entire folders, transcribe speech with timestamps, translate into 33 languages, generate natural neural narration, burn synchronized subtitles, and export verified MP4 files with your top-right FOREVER watermark.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('new-translation')}
              className="btn-accent px-5 py-2.5 rounded-lg text-sm flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              New Translation
            </button>
            <button
              type="button"
              onClick={() => onNavigate('batch')}
              className="px-4 py-2.5 rounded-lg border border-[#252B36] text-sm font-medium text-white hover:bg-[#1C2230] transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <FolderOpen className="w-4 h-4 text-[#A0A7B4]" />
              Batch Folder
            </button>
            <button
              type="button"
              onClick={() => onNavigate('logo-watermark')}
              className="px-3 py-2.5 text-sm text-[#A0A7B4] hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Watermark Setup
            </button>
          </div>
        </div>
        <div className="lg:col-span-5 relative min-h-[220px] bg-[#0B0E14]">
          <img
            src="/src/assets/images/thumb_himalaya_doc_1798555907691.jpg"
            alt="Himalayan documentary still in FOREVER Translate Studio"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#080A0F]/85 via-transparent to-transparent flex items-end p-5">
            <div className="text-xs text-[#E4E7EC] flex flex-wrap items-center gap-2">
              <span className="font-medium text-white">Local FFmpeg Engine Ready</span>
              <span aria-hidden="true">·</span>
              <span>{geminiConfigured ? 'Gemini AI Connected' : 'AI Key Needed for Live Dubbing'}</span>
            </div>
          </div>
        </div>
      </section>

      {/* 4-Column Tabular KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Videos Processed', value: String(stats.totalVideosProcessed), sub: `${stats.totalProjects} projects in library` },
          { label: 'Translated Minutes', value: `${stats.totalTranslatedMinutes.toFixed(1)}`, sub: 'Verified MP4 runtime' },
          { label: 'Active Jobs', value: String(stats.activeJobs), sub: stats.failedJobs > 0 ? `${stats.failedJobs} failed need retry` : 'Queue healthy' },
          { label: 'Available Disk Space', value: formatBytes(stats.diskFreeBytes), sub: `of ${formatBytes(stats.diskTotalBytes)} volume` },
        ].map((kpi) => (
          <div key={kpi.label} className="panel-hairline rounded-xl p-5 space-y-1.5">
            <p className="text-xs text-[#A0A7B4]">{kpi.label}</p>
            <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-white">{kpi.value}</p>
            <p className="text-xs text-[#6C7484]">{kpi.sub}</p>
          </div>
        ))}
      </section>

      {/* Recent Projects */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold text-white">Recent Projects</h2>
          <button
            type="button"
            onClick={() => onNavigate('library')}
            className="text-xs text-[#A0A7B4] hover:text-[#B7F36B] flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            View library <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {projects.slice(0, 4).map((proj) => (
            <button
              key={proj.id}
              type="button"
              onClick={() => onSelectProject(proj.id, 'language-studio')}
              className="group text-left panel-hairline rounded-xl overflow-hidden hover:border-[#363F4E] transition-colors flex flex-col"
            >
              <div className="aspect-video w-full bg-[#0B0E14] overflow-hidden relative">
                <img
                  src={proj.thumbnailUrl}
                  alt={proj.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                />
                <div className="absolute bottom-2 right-2 font-mono text-[11px] bg-black/75 text-white px-1.5 py-0.5 rounded tabular-nums">
                  {formatTimecode(proj.durationSec)}
                </div>
              </div>
              <div className="p-4 space-y-1.5 flex-1">
                <h3 className="text-sm font-semibold text-white truncate">{proj.name}</h3>
                <p className="text-xs text-[#A0A7B4] truncate">
                  {getLanguageByCode(proj.sourceLanguage).name} → {proj.targetLanguages.map((c) => getLanguageByCode(c).name).join(', ')}
                </p>
                <div className="pt-1 text-xs text-[#6C7484] flex items-center gap-1.5 font-mono tabular-nums">
                  <span>{proj.width}×{proj.height}</span>
                  <span aria-hidden="true">·</span>
                  <span>{proj.fps} fps</span>
                  <span aria-hidden="true">·</span>
                  <StatusText status={proj.status} />
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Active Jobs & Recent Exports Split */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="panel-hairline rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white">Active Processing Queue</h2>
            <button
              type="button"
              onClick={() => onNavigate('batch')}
              className="text-xs text-[#A0A7B4] hover:text-[#B7F36B]"
            >
              Manage queue
            </button>
          </div>
          {activeJobs.length === 0 ? (
            <p className="text-sm text-[#6C7484] py-4">
              No active jobs running right now. Start a translation or enqueue a folder batch to begin real FFmpeg rendering.
            </p>
          ) : (
            <div className="divide-y divide-[#1A202B]">
              {activeJobs.slice(0, 5).map((job) => (
                <div key={job.id} className="py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-white truncate">{job.projectName}</span>
                    <span className="font-mono text-xs text-[#B7F36B] tabular-nums shrink-0">{job.progress}%</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-[#A0A7B4]">
                    <span>{getLanguageByCode(job.targetLanguage).name} · {job.resolution}</span>
                    <StatusText status={job.status} label={job.stageLabel} />
                  </div>
                  <div className="h-1 bg-[#1A202B] rounded-full overflow-hidden">
                    <div className="h-full bg-[#B7F36B] transition-all duration-300" style={{ width: `${job.progress}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel-hairline rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white">Recent Exported Videos</h2>
            <button
              type="button"
              onClick={() => onNavigate('export-center')}
              className="text-xs text-[#A0A7B4] hover:text-[#B7F36B]"
            >
              Open Export Center
            </button>
          </div>
          {outputs.length === 0 ? (
            <p className="text-sm text-[#6C7484] py-4">
              No exported MP4 files yet. Completed videos verified by FFprobe will appear here with download and subtitle links.
            </p>
          ) : (
            <div className="divide-y divide-[#1A202B]">
              {outputs.slice(0, 5).map((out) => (
                <div key={out.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-white truncate">{out.projectName}</p>
                    <p className="text-xs text-[#A0A7B4] font-mono tabular-nums">
                      {getLanguageByCode(out.language).name} · {out.width}×{out.height} · {formatTimecode(out.durationSec)} · {formatBytes(out.fileSizeBytes)}
                    </p>
                  </div>
                  <a
                    href={`${out.downloadUrl}?download=1`}
                    className="px-3 py-1.5 rounded-md border border-[#252B36] text-xs font-medium text-white hover:border-[#B7F36B] hover:text-[#B7F36B] whitespace-nowrap shrink-0"
                  >
                    Download MP4
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                            2. NEW TRANSLATION                              */
/* -------------------------------------------------------------------------- */
export function NewTranslationView({
  projects,
  activeProjectId,
  settings,
  geminiConfigured,
  onSelectProject,
  onEnqueue,
  onNavigate,
  onToast,
}: {
  projects: StudioProject[];
  activeProjectId: string;
  settings: StudioSettings;
  geminiConfigured: boolean;
  onSelectProject: (id: string) => void;
  onEnqueue: (payload: {
    projectId: string;
    targetLanguages: string[];
    voiceId: string;
    format?: ExportFormat;
    resolution: ExportResolution;
    quality: ExportQuality;
    videoBitrateKbps?: number;
    audioBitrateKbps?: number;
    targetFps?: number;
    subtitleMode: SubtitleExportMode;
    watermarkEnabled: boolean;
    skipTts: boolean;
  }) => Promise<void>;
  onNavigate: (page: PageId) => void;
  onToast: SharedToast;
}) {
  const project = projects.find((p) => p.id === activeProjectId) || projects[0];
  const [targetLangs, setTargetLangs] = useState<string[]>(project?.targetLanguages || ['ne']);
  const [voiceId, setVoiceId] = useState(settings.defaultVoiceId || 'kore-documentary');
  const [resolution, setResolution] = useState<ExportResolution>(settings.defaultOutputResolution);
  const [quality, setQuality] = useState<ExportQuality>(settings.defaultQuality);
  const [subtitleMode, setSubtitleMode] = useState<SubtitleExportMode>(settings.defaultSubtitleMode);
  const [watermarkEnabled, setWatermarkEnabled] = useState(
    settings.watermark.enabled && settings.watermark.applyByDefault !== false
  );
  const [submitting, setSubmitting] = useState(false);

  const toggleLang = (code: string) => {
    setTargetLangs((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleStart = async (skipTts: boolean) => {
    if (!project) {
      onToast('Import or select a video project first.', 'error');
      return;
    }
    if (targetLangs.length === 0) {
      onToast('Select at least one target language.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await onEnqueue({
        projectId: project.id,
        targetLanguages: targetLangs,
        voiceId,
        format: settings.defaultVideoFormat,
        resolution,
        quality,
        videoBitrateKbps: settings.defaultVideoBitrateKbps,
        audioBitrateKbps: settings.defaultAudioBitrateKbps,
        targetFps: settings.preserveFrameRate ? undefined : settings.defaultTargetFps,
        subtitleMode,
        watermarkEnabled,
        skipTts,
      });
      onToast(
        skipTts
          ? `Queued ${targetLangs.length} FFmpeg video + watermark export job${targetLangs.length > 1 ? 's' : ''}.`
          : `Queued ${targetLangs.length} AI translation & neural dubbing job${targetLangs.length > 1 ? 's' : ''}.`,
        'success'
      );
      onNavigate('batch');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to start job.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (!project) {
    return (
      <div className="panel-hairline rounded-xl p-10 text-center space-y-4">
        <p className="text-white font-semibold">No video project selected</p>
        <p className="text-sm text-[#A0A7B4]">Import a local video file or folder to start translating.</p>
        <button type="button" onClick={() => onNavigate('import')} className="btn-accent px-5 py-2.5 rounded-lg text-sm">
          Import Video
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-6">
          <div className="panel-hairline rounded-xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-white">1. Select Source Video</h2>
            <label htmlFor="nt-project" className="block text-xs text-[#A0A7B4]">
              Project from library
            </label>
            <select
              id="nt-project"
              value={project.id}
              onChange={(e) => {
                onSelectProject(e.target.value);
                const found = projects.find((p) => p.id === e.target.value);
                if (found) setTargetLangs(found.targetLanguages);
              }}
              className="input-studio w-full rounded-lg px-3 py-2.5 text-sm"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.width}×{p.height} · {formatTimecode(p.durationSec)})
                </option>
              ))}
            </select>
            <div className="flex flex-wrap items-center gap-3 text-xs text-[#A0A7B4] font-mono tabular-nums">
              <span>{project.sourceFilename}</span>
              <span aria-hidden="true">·</span>
              <span>{project.width}×{project.height}</span>
              <span aria-hidden="true">·</span>
              <span>{project.fps} fps</span>
              <span aria-hidden="true">·</span>
              <span>{project.segments.length} transcript segments</span>
            </div>
          </div>

          <div className="panel-hairline rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-white">2. Choose Target Languages ({targetLangs.length} selected)</h2>
              <button
                type="button"
                onClick={() => setTargetLangs(['ne', 'hi', 'ja', 'fr', 'de'])}
                className="text-xs text-[#A0A7B4] hover:text-[#B7F36B]"
              >
                Select 5 popular
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-[300px] overflow-y-auto pr-1">
              {STUDIO_LANGUAGES.map((lang) => {
                const active = targetLangs.includes(lang.code);
                return (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => toggleLang(lang.code)}
                    className={`px-3 py-2 rounded-lg text-left border text-xs transition-colors ${
                      active
                        ? 'bg-[#B7F36B]/12 border-[#B7F36B] text-white'
                        : 'bg-[#0B0E14] border-[#252B36] text-[#A0A7B4] hover:text-white hover:border-[#363F4E]'
                    }`}
                  >
                    <div className="font-medium truncate">{lang.name}</div>
                    <div className="text-[11px] opacity-75 truncate">{lang.nativeName}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 space-y-6">
          <div className="panel-hairline rounded-xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-white">3. Voice & Export Settings</h2>

            <div className="space-y-1.5">
              <label htmlFor="nt-voice" className="block text-xs text-[#A0A7B4]">Default neural voice</label>
              <select
                id="nt-voice"
                value={voiceId}
                onChange={(e) => setVoiceId(e.target.value)}
                className="input-studio w-full rounded-lg px-3 py-2.5 text-sm"
              >
                {STUDIO_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} — {v.gender}, {v.narrationType} ({v.locality})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="nt-res" className="block text-xs text-[#A0A7B4]">Output resolution</label>
                <select
                  id="nt-res"
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value as ExportResolution)}
                  className="input-studio w-full rounded-lg px-3 py-2.5 text-sm"
                >
                  <option value="source">Original ({project.width}×{project.height})</option>
                  <option value="720p">720p HD</option>
                  <option value="1080p">1080p Full HD</option>
                  <option value="4k">4K UHD</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="nt-quality" className="block text-xs text-[#A0A7B4]">Encoding quality</label>
                <select
                  id="nt-quality"
                  value={quality}
                  onChange={(e) => setQuality(e.target.value as ExportQuality)}
                  className="input-studio w-full rounded-lg px-3 py-2.5 text-sm"
                >
                  <option value="high">High (CRF 20)</option>
                  <option value="standard">Standard (CRF 25)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="nt-subs" className="block text-xs text-[#A0A7B4]">Subtitle output</label>
              <select
                id="nt-subs"
                value={subtitleMode}
                onChange={(e) => setSubtitleMode(e.target.value as SubtitleExportMode)}
                className="input-studio w-full rounded-lg px-3 py-2.5 text-sm"
              >
                <option value="burned_in">Permanently burned-in subtitles</option>
                <option value="sidecar">Separate subtitle files (SRT / VTT / ASS)</option>
                <option value="none">No subtitles</option>
              </select>
            </div>

            <label className="flex items-center justify-between gap-3 py-2 border-t border-[#1A202B] cursor-pointer">
              <div>
                <p className="text-sm text-white">Include FOREVER top-right watermark</p>
                <p className="text-xs text-[#A0A7B4]">
                  {settings.watermark.marginInchesRef}" reference inset · {settings.watermark.widthPercent}% width · {Math.round(settings.watermark.opacity * 100)}% opacity
                </p>
              </div>
              <input
                type="checkbox"
                checked={watermarkEnabled}
                onChange={(e) => setWatermarkEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#B7F36B]"
              />
            </label>

            {settings.showCloudWarning && (
              <div className="rounded-lg bg-[#0B0E14] border border-[#252B36] p-3 text-xs text-[#A0A7B4] leading-relaxed">
                When AI dubbing runs, only extracted speech audio and transcript text are sent to the configured server-side Gemini AI provider. Source video files remain local.
              </div>
            )}

            <div className="space-y-2.5 pt-2">
              <button
                type="button"
                disabled={submitting || targetLangs.length === 0}
                onClick={() => void handleStart(false)}
                className="btn-accent w-full py-3 rounded-lg text-sm"
              >
                {submitting
                  ? 'Queueing Jobs...'
                  : `Translate, Dub & Export (${targetLangs.length} ${(settings.defaultVideoFormat || 'mp4').toUpperCase()}${targetLangs.length === 1 ? '' : 's'})`}
              </button>
              <button
                type="button"
                disabled={submitting || targetLangs.length === 0}
                onClick={() => void handleStart(true)}
                className="w-full py-2.5 rounded-lg border border-[#252B36] text-sm font-medium text-white hover:bg-[#1C2230] transition-colors"
              >
                Render Video + Subtitles + Watermark Now
              </button>
              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('export-settings')}
                  className="text-[#B7F36B] hover:underline"
                >
                  Open full Video Export Settings →
                </button>
                {!geminiConfigured && (
                  <button
                    type="button"
                    onClick={() => onNavigate('settings')}
                    className="text-amber-300 hover:underline"
                  >
                    Configure AI Providers →
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                             3. VIDEO IMPORT                                */
/* -------------------------------------------------------------------------- */
export function ImportView({
  projects,
  onUploadCompleted,
  onSelectProject,
  onDeleteProject,
  onNavigate,
  onToast,
}: {
  projects: StudioProject[];
  onUploadCompleted: (project: StudioProject) => void;
  onSelectProject: (id: string, page?: PageId) => void;
  onDeleteProject: (id: string) => Promise<void>;
  onNavigate: (page: PageId) => void;
  onToast: SharedToast;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const [dragging, setDragging] = useState(false);
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);

  useEffect(() => {
    const map = controllersRef.current;
    return () => {
      for (const ctrl of map.values()) {
        ctrl.abort();
      }
      map.clear();
    };
  }, []);

  const patchItem = (localId: string, patch: Partial<UploadQueueItem>) => {
    setQueue((prev) => prev.map((it) => (it.localId === localId ? { ...it, ...patch } : it)));
  };

  const startUploadItem = async (item: UploadQueueItem) => {
    const existing = controllersRef.current.get(item.localId);
    if (existing) existing.abort();
    const controller = new AbortController();
    controllersRef.current.set(item.localId, controller);

    try {
      const project = await uploadFileInChunks({
        item,
        signal: controller.signal,
        onPatch: (patch) => patchItem(item.localId, patch),
      });
      onUploadCompleted(project);
      onToast(`Uploaded & verified "${item.filename}" with FFprobe.`, 'success');
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      const apiErr = err instanceof StudioApiError ? err : buildNetworkDiagnosticError(err, `Upload ${item.filename}`);
      patchItem(item.localId, {
        status: 'failed',
        speedBytesPerSec: 0,
        etaSeconds: null,
        error: apiErr.toDiagnostic(),
      });
      onToast(`${item.filename}: ${apiErr.message}`, 'error');
    } finally {
      if (controllersRef.current.get(item.localId) === controller) {
        controllersRef.current.delete(item.localId);
      }
    }
  };

  const enqueueFiles = (entries: Array<{ file: File; relativePath: string }>) => {
    const valid = entries.filter((e) => isSupportedMediaFile(e.file.name));
    const skippedCount = entries.length - valid.length;
    if (valid.length === 0) {
      onToast(
        'No supported video or audio files found. Supported video: MP4, MOV, MKV, AVI, WEBM, M4V. Audio: MP3, WAV, AAC, FLAC, M4A.',
        'error'
      );
      return;
    }
    if (skippedCount > 0) {
      onToast(`Added ${valid.length} media file(s); skipped ${skippedCount} unsupported file(s).`, 'info');
    }

    const newItems: UploadQueueItem[] = valid.map(({ file, relativePath }) => ({
      localId: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      file,
      filename: file.name,
      relativePath,
      extension: getMediaFormatLabel(file.name),
      fileSize: file.size,
      uploadedBytes: 0,
      percent: 0,
      speedBytesPerSec: 0,
      etaSeconds: null,
      status: 'queued',
      uploadId: null,
      totalChunks: Math.max(1, Math.ceil(file.size / (8 * 1024 * 1024))),
      completedChunks: [],
      projectId: null,
      error: null,
    }));

    setQueue((prev) => [...newItems, ...prev]);

    // Stream uploads cleanly (2 concurrent sessions max to keep disk/CPU steady)
    const pool = [...newItems];
    const runWorker = async () => {
      while (pool.length > 0) {
        const next = pool.shift();
        if (!next) break;
        await startUploadItem(next);
      }
    };
    const concurrency = Math.min(2, newItems.length);
    for (let i = 0; i < concurrency; i++) {
      void runWorker();
    }
  };

  const handleFileInput = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const entries = Array.from(list).map((file) => ({
      file,
      relativePath: file.webkitRelativePath || file.name,
    }));
    enqueueFiles(entries);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const collected = await collectDroppedMediaFiles(e.dataTransfer);
    enqueueFiles(collected);
  };

  const handlePause = (item: UploadQueueItem) => {
    const ctrl = controllersRef.current.get(item.localId);
    if (ctrl) ctrl.abort();
    patchItem(item.localId, {
      status: 'paused',
      speedBytesPerSec: 0,
      etaSeconds: null,
    });
  };

  const handleResumeOrRetry = (item: UploadQueueItem) => {
    patchItem(item.localId, { status: 'queued', error: null });
    void startUploadItem({ ...item, status: 'queued', error: null });
  };

  const handleCancel = async (item: UploadQueueItem) => {
    const ctrl = controllersRef.current.get(item.localId);
    if (ctrl) ctrl.abort();
    if (item.uploadId) {
      try {
        await studioApi.cancelUpload(item.uploadId);
      } catch {
        // ignore cleanup errors
      }
    }
    patchItem(item.localId, {
      status: 'cancelled',
      speedBytesPerSec: 0,
      etaSeconds: null,
    });
  };

  const handleRemoveItem = async (item: UploadQueueItem) => {
    if (item.status === 'uploading' || item.status === 'assembling') {
      await handleCancel(item);
    }
    setQueue((prev) => prev.filter((x) => x.localId !== item.localId));
  };

  const handleClearAll = async () => {
    for (const item of queue) {
      if (item.status === 'uploading' || item.status === 'paused') {
        const ctrl = controllersRef.current.get(item.localId);
        if (ctrl) ctrl.abort();
        if (item.uploadId) {
          void studioApi.cancelUpload(item.uploadId).catch(() => {});
        }
      }
    }
    setQueue([]);
  };

  const activeCount = queue.filter((q) => q.status === 'uploading' || q.status === 'assembling' || q.status === 'queued').length;

  return (
    <div className="space-y-6">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => void handleDrop(e)}
        className={`panel-hairline rounded-2xl p-8 sm:p-10 text-center transition-colors border-dashed ${
          dragging ? 'border-[#B7F36B] bg-[#B7F36B]/5' : ''
        }`}
      >
        <Upload className="w-8 h-8 mx-auto text-[#B7F36B] mb-3" />
        <h2 className="text-lg font-semibold text-white">Drop videos, audio tracks, or entire folders here</h2>
        <p className="text-sm text-[#A0A7B4] mt-1 max-w-2xl mx-auto">
          Supports large 1080p & 4K files via resumable 8 MB chunk streaming (MP4, MOV, MKV, AVI, WEBM, M4V, MP3, WAV, AAC, FLAC, M4A). No browser memory overload.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
          <button
            type="button"
            onClick={() => {
              if (fileInputRef.current) fileInputRef.current.value = '';
              fileInputRef.current?.click();
            }}
            className="btn-accent px-5 py-2.5 rounded-lg text-sm whitespace-nowrap shrink-0"
          >
            Select Video / Audio Files
          </button>
          <button
            type="button"
            onClick={() => {
              if (folderInputRef.current) folderInputRef.current.value = '';
              folderInputRef.current?.click();
            }}
            className="px-4 py-2.5 rounded-lg border border-[#252B36] text-sm font-medium text-white hover:bg-[#1C2230] whitespace-nowrap shrink-0"
          >
            Select Entire Folder
          </button>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="px-4 py-2.5 rounded-lg border border-[#252B36] text-xs font-medium text-[#A0A7B4] hover:text-white whitespace-nowrap shrink-0"
          >
            Upload Diagnostics
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={[...SUPPORTED_VIDEO_EXTENSIONS, ...SUPPORTED_AUDIO_EXTENSIONS].join(',')}
          className="hidden"
          onChange={(e) => handleFileInput(e.target.files)}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          webkitdirectory=""
          className="hidden"
          onChange={(e) => handleFileInput(e.target.files)}
        />
      </div>

      {/* Live Chunked Upload Queue */}
      {queue.length > 0 && (
        <div className="panel-hairline rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#252B36] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h3 className="text-sm font-semibold text-white">
                Upload Queue ({queue.length} file{queue.length === 1 ? '' : 's'})
              </h3>
              {activeCount > 0 && (
                <span className="text-xs text-[#B7F36B] font-mono tabular-nums">
                  {activeCount} streaming in 8 MB chunks
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {queue.some((q) => q.status === 'failed') && (
                <button
                  type="button"
                  onClick={() => queue.filter((q) => q.status === 'failed').forEach(handleResumeOrRetry)}
                  className="px-3 py-1.5 rounded-md border border-[#252B36] text-xs text-[#B7F36B] hover:border-[#B7F36B]"
                >
                  Retry All Failed
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleClearAll()}
                className="px-3 py-1.5 rounded-md border border-[#252B36] text-xs text-[#A0A7B4] hover:text-red-400"
              >
                Remove All
              </button>
            </div>
          </div>

          <div className="divide-y divide-[#1A202B]">
            {queue.map((item) => {
              const statusText =
                item.status === 'uploading'
                  ? `Uploading (${item.completedChunks.length}/${item.totalChunks} chunks)`
                  : item.status === 'assembling'
                    ? 'Assembling & verifying with FFprobe...'
                    : item.status === 'completed'
                      ? 'Upload complete'
                      : item.status === 'paused'
                        ? 'Paused'
                        : item.status === 'cancelled'
                          ? 'Cancelled'
                          : item.status === 'failed'
                            ? 'Upload failed'
                            : 'Queued';

              return (
                <div key={item.localId} className="p-4 sm:px-5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-white truncate">{item.filename}</span>
                        <span className="px-1.5 py-0.5 rounded bg-[#1A202B] border border-[#252B36] text-[10px] font-mono text-[#A0A7B4]">
                          {item.extension}
                        </span>
                        {item.relativePath !== item.filename && (
                          <span className="text-xs text-[#6C7484] truncate font-mono">{item.relativePath}</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-[#A0A7B4] font-mono tabular-nums mt-1">
                        <span>
                          {formatBytes(item.uploadedBytes)} / {formatBytes(item.fileSize)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-white font-semibold">{item.percent}%</span>
                        {item.status === 'uploading' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{formatSpeed(item.speedBytesPerSec)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatEta(item.etaSeconds)}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-sans font-medium ${
                            item.status === 'completed'
                              ? 'text-[#B7F36B]'
                              : item.status === 'failed'
                                ? 'text-red-400'
                                : item.status === 'paused' || item.status === 'cancelled'
                                  ? 'text-amber-300'
                                  : 'text-white'
                          }`}
                        >
                          {item.status === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />}
                          {statusText}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.status === 'uploading' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handlePause(item)}
                            className="px-2.5 py-1.5 rounded-md border border-[#252B36] text-xs text-white hover:bg-[#1C2230] flex items-center gap-1"
                          >
                            <Pause className="w-3 h-3" /> Pause
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCancel(item)}
                            className="px-2.5 py-1.5 rounded-md border border-[#252B36] text-xs text-amber-300 hover:bg-[#1C2230]"
                          >
                            Cancel
                          </button>
                        </>
                      )}
                      {(item.status === 'paused' || item.status === 'failed' || item.status === 'cancelled') && (
                        <button
                          type="button"
                          onClick={() => handleResumeOrRetry(item)}
                          className="px-2.5 py-1.5 rounded-md border border-[#B7F36B]/50 text-xs text-[#B7F36B] hover:bg-[#B7F36B]/10 flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" /> {item.status === 'paused' ? 'Resume' : 'Retry'}
                        </button>
                      )}
                      {item.status === 'completed' && item.projectId && (
                        <>
                          <button
                            type="button"
                            onClick={() => onSelectProject(item.projectId!, 'preview-sync')}
                            className="px-2.5 py-1.5 rounded-md bg-[#1C2230] text-xs font-medium text-[#B7F36B] hover:bg-[#252D3F]"
                          >
                            Preview Video
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectProject(item.projectId!, 'new-translation')}
                            className="px-2.5 py-1.5 rounded-md border border-[#252B36] text-xs text-white hover:border-[#B7F36B]"
                          >
                            Translate
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove ${item.filename}`}
                        onClick={() => void handleRemoveItem(item)}
                        className="p-1.5 text-[#6C7484] hover:text-red-400"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Real byte progress bar */}
                  <div className="h-1.5 bg-[#1A202B] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-200 ${
                        item.status === 'failed'
                          ? 'bg-red-500'
                          : item.status === 'paused' || item.status === 'cancelled'
                            ? 'bg-amber-400'
                            : 'bg-[#B7F36B]'
                      }`}
                      style={{ width: `${item.percent}%` }}
                    />
                  </div>

                  {/* Detailed structured upload diagnostic error */}
                  {item.error && (
                    <div className="rounded-lg bg-[#1A1013] border border-red-500/40 p-3 text-xs space-y-1">
                      <div className="flex items-center gap-2 text-red-300 font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{item.error.title}: {item.error.message}</span>
                      </div>
                      <p className="text-[#A0A7B4]"><strong className="text-white">Cause:</strong> {item.error.details}</p>
                      <p className="text-[#B7F36B]"><strong>Suggested fix:</strong> {item.error.suggestedSolution}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Imported Files Table */}
      <div className="panel-hairline rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#252B36] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Imported Media ({projects.length})</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="border-b border-[#252B36] text-xs text-[#A0A7B4]">
                <th className="py-3 px-4 font-medium">File / Project</th>
                <th className="py-3 px-4 font-medium">Duration</th>
                <th className="py-3 px-4 font-medium">Resolution</th>
                <th className="py-3 px-4 font-medium">Frame Rate</th>
                <th className="py-3 px-4 font-medium">Size</th>
                <th className="py-3 px-4 font-medium">Audio</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A202B] text-sm">
              {projects.map((p) => (
                <tr key={p.id} className="hover:bg-[#161B25]">
                  <td className="py-3 px-4">
                    <div className="text-white font-medium">{p.name}</div>
                    <div className="text-xs text-[#6C7484] font-mono">{p.sourceFilename}</div>
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-[#E4E7EC]">{formatTimecode(p.durationSec)}</td>
                  <td className="py-3 px-4 font-mono tabular-nums text-[#E4E7EC]">{p.width}×{p.height}</td>
                  <td className="py-3 px-4 font-mono tabular-nums text-[#E4E7EC]">{p.fps} fps</td>
                  <td className="py-3 px-4 font-mono tabular-nums text-[#E4E7EC]">{formatBytes(p.fileSizeBytes)}</td>
                  <td className="py-3 px-4 text-xs text-[#A0A7B4]">{p.hasAudio ? `Available (${p.audioCodec})` : 'Missing audio'}</td>
                  <td className="py-3 px-4 text-right whitespace-nowrap space-x-3">
                    <button
                      type="button"
                      onClick={() => onSelectProject(p.id, 'preview-sync')}
                      className="text-xs text-[#B7F36B] hover:underline"
                    >
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectProject(p.id, 'new-translation')}
                      className="text-xs text-white hover:underline"
                    >
                      Translate
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${p.name}`}
                      onClick={() => void onDeleteProject(p.id)}
                      className="text-xs text-[#6C7484] hover:text-red-400"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                           4. BATCH TRANSLATION                             */
/* -------------------------------------------------------------------------- */
export function BatchTranslationView({
  projects,
  jobs,
  queuePaused,
  settings,
  onEnqueueBatch,
  onTogglePause,
  onCancelJob,
  onRetryJob,
  onDeleteJob,
  onToast,
}: {
  projects: StudioProject[];
  jobs: ProcessingJob[];
  queuePaused: boolean;
  settings: StudioSettings;
  onEnqueueBatch: (payload: {
    projectIds: string[];
    targetLanguages: string[];
    voiceId: string;
    format?: ExportFormat;
    resolution: ExportResolution;
    quality: ExportQuality;
    videoBitrateKbps?: number;
    audioBitrateKbps?: number;
    targetFps?: number;
    subtitleMode: SubtitleExportMode;
    watermarkEnabled: boolean;
    skipTts: boolean;
  }) => Promise<void>;
  onTogglePause: () => Promise<void>;
  onCancelJob: (id: string) => Promise<void>;
  onRetryJob: (id: string) => Promise<void>;
  onDeleteJob: (id: string) => Promise<void>;
  onToast: SharedToast;
}) {
  const [selectedProjects, setSelectedProjects] = useState<string[]>(projects.slice(0, 1).map((p) => p.id));
  const [selectedLangs, setSelectedLangs] = useState<string[]>(['ne', 'hi', 'ja']);
  const [skipTts, setSkipTts] = useState(true);
  const [busy, setBusy] = useState(false);

  const toggleProject = (id: string) => {
    setSelectedProjects((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const toggleLang = (code: string) => {
    setSelectedLangs((prev) => (prev.includes(code) ? prev.filter((x) => x !== code) : [...prev, code]));
  };

  const totalPairs = selectedProjects.length * selectedLangs.length;

  const handleQueue = async () => {
    if (totalPairs === 0) {
      onToast('Select at least one video and one language.', 'error');
      return;
    }
    setBusy(true);
    try {
      await onEnqueueBatch({
        projectIds: selectedProjects,
        targetLanguages: selectedLangs,
        voiceId: settings.defaultVoiceId,
        format: settings.defaultVideoFormat,
        resolution: settings.defaultOutputResolution,
        quality: settings.defaultQuality,
        videoBitrateKbps: settings.defaultVideoBitrateKbps,
        audioBitrateKbps: settings.defaultAudioBitrateKbps,
        targetFps: settings.preserveFrameRate ? undefined : settings.defaultTargetFps,
        subtitleMode: settings.defaultSubtitleMode,
        watermarkEnabled: settings.watermark.enabled && settings.watermark.applyByDefault !== false,
        skipTts,
      });
      onToast(`Enqueued ${totalPairs} batch job${totalPairs > 1 ? 's' : ''}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Batch enqueue failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 panel-hairline rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Select Videos ({selectedProjects.length})</h2>
            <button
              type="button"
              onClick={() =>
                setSelectedProjects(selectedProjects.length === projects.length ? [] : projects.map((p) => p.id))
              }
              className="text-xs text-[#A0A7B4] hover:text-[#B7F36B]"
            >
              {selectedProjects.length === projects.length ? 'Clear all' : 'Select all'}
            </button>
          </div>
          <div className="space-y-2 max-h-[240px] overflow-y-auto pr-1">
            {projects.map((p) => {
              const checked = selectedProjects.includes(p.id);
              return (
                <label
                  key={p.id}
                  className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                    checked ? 'border-[#B7F36B] bg-[#B7F36B]/8' : 'border-[#252B36] bg-[#0B0E14] hover:border-[#363F4E]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleProject(p.id)}
                    className="accent-[#B7F36B]"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-white truncate">{p.name}</p>
                    <p className="text-xs text-[#6C7484] font-mono tabular-nums">
                      {p.width}×{p.height} · {formatTimecode(p.durationSec)}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-6 panel-hairline rounded-xl p-5 space-y-4">
          <h2 className="text-base font-semibold text-white">Select Target Languages ({selectedLangs.length})</h2>
          <div className="flex flex-wrap gap-2 max-h-[150px] overflow-y-auto">
            {STUDIO_LANGUAGES.slice(0, 18).map((lang) => {
              const active = selectedLangs.includes(lang.code);
              return (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => toggleLang(lang.code)}
                  className={`px-3 py-1.5 rounded-md border text-xs transition-colors whitespace-nowrap ${
                    active ? 'border-[#B7F36B] bg-[#B7F36B]/15 text-white' : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4] hover:text-white'
                  }`}
                >
                  {lang.name}
                </button>
              );
            })}
          </div>
          <label className="flex items-center gap-2 text-xs text-[#A0A7B4] cursor-pointer">
            <input
              type="checkbox"
              checked={skipTts}
              onChange={(e) => setSkipTts(e.target.checked)}
              className="accent-[#B7F36B]"
            />
            Fast FFmpeg subtitle + watermark export (skip live neural TTS synthesis)
          </label>
          <button
            type="button"
            disabled={busy || totalPairs === 0}
            onClick={() => void handleQueue()}
            className="btn-accent w-full py-2.5 rounded-lg text-sm"
          >
            {busy ? 'Enqueueing...' : `Start Batch Queue (${totalPairs} output MP4${totalPairs === 1 ? '' : 's'})`}
          </button>
        </div>
      </div>

      {/* Processing Queue Table */}
      <div className="panel-hairline rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#252B36] flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-white">Processing Queue ({jobs.length})</h3>
          <button
            type="button"
            onClick={() => void onTogglePause()}
            className="px-3.5 py-1.5 rounded-lg border border-[#252B36] text-xs font-medium text-white hover:bg-[#1C2230] flex items-center gap-1.5"
          >
            {queuePaused ? <Play className="w-3.5 h-3.5 text-[#B7F36B]" /> : <Pause className="w-3.5 h-3.5 text-amber-300" />}
            {queuePaused ? 'Resume Queue' : 'Pause Queue'}
          </button>
        </div>
        {jobs.length === 0 ? (
          <p className="p-6 text-sm text-[#6C7484]">No batch jobs queued yet. Select videos and languages above to start real background FFmpeg processing.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead>
                <tr className="border-b border-[#252B36] text-xs text-[#A0A7B4]">
                  <th className="py-3 px-4 font-medium">Project</th>
                  <th className="py-3 px-4 font-medium">Language</th>
                  <th className="py-3 px-4 font-medium">Stage</th>
                  <th className="py-3 px-4 font-medium">Progress</th>
                  <th className="py-3 px-4 font-medium">Details</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A202B] text-sm">
                {jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-[#161B25]">
                    <td className="py-3 px-4 text-white">{job.projectName}</td>
                    <td className="py-3 px-4 text-[#A0A7B4]">{getLanguageByCode(job.targetLanguage).name}</td>
                    <td className="py-3 px-4"><StatusText status={job.status} label={job.stageLabel} /></td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-white w-36">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 bg-[#1A202B] rounded-full overflow-hidden">
                          <div className="h-full bg-[#B7F36B]" style={{ width: `${job.progress}%` }} />
                        </div>
                        <span>{job.progress}%</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-[#A0A7B4] max-w-xs truncate">
                      {job.errorMessage ? (
                        <span className="text-red-400" title={job.errorMessage}>{job.errorMessage}</span>
                      ) : (
                        `${job.resolution} · ${job.subtitleMode} · ${job.watermarkEnabled ? 'Watermark on' : 'No watermark'}`
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      {(job.status === 'failed' || job.status === 'cancelled') && (
                        <button
                          type="button"
                          onClick={() => void onRetryJob(job.id)}
                          className="inline-flex items-center gap-1 text-xs text-[#B7F36B] hover:underline"
                        >
                          <RotateCcw className="w-3 h-3" /> Retry
                        </button>
                      )}
                      {job.status === 'waiting' && (
                        <button
                          type="button"
                          onClick={() => void onCancelJob(job.id)}
                          className="inline-flex items-center gap-1 text-xs text-amber-300 hover:underline"
                        >
                          <X className="w-3 h-3" /> Cancel
                        </button>
                      )}
                      {['completed', 'failed', 'cancelled'].includes(job.status) && (
                        <button
                          type="button"
                          aria-label={`Delete job ${job.projectName}`}
                          onClick={() => void onDeleteJob(job.id)}
                          className="text-xs text-[#6C7484] hover:text-red-400"
                        >
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                             5. VIDEO LIBRARY                               */
/* -------------------------------------------------------------------------- */
export function LibraryView({
  projects,
  onSelectProject,
  onRenameProject,
  onDeleteProject,
  onNavigate,
}: {
  projects: StudioProject[];
  onSelectProject: (id: string, nextPage?: PageId) => void;
  onRenameProject: (id: string, name: string) => Promise<void>;
  onDeleteProject: (id: string) => Promise<void>;
  onNavigate: (page: PageId) => void;
}) {
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sourceFilename.toLowerCase().includes(q) ||
        p.targetLanguages.some((c) => getLanguageByCode(c).name.toLowerCase().includes(q))
    );
  }, [projects, query]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-[#6C7484] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects or languages..."
            className="input-studio w-full rounded-lg pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <button
          type="button"
          onClick={() => onNavigate('import')}
          className="btn-accent px-4 py-2 rounded-lg text-sm whitespace-nowrap shrink-0"
        >
          Import Media
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {filtered.map((proj) => (
          <div key={proj.id} className="panel-hairline rounded-xl overflow-hidden flex flex-col">
            <div className="aspect-video bg-[#0B0E14] relative overflow-hidden">
              <img
                src={proj.thumbnailUrl}
                alt={proj.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <span className="absolute bottom-2 right-2 bg-black/75 text-white font-mono text-[11px] px-1.5 py-0.5 rounded tabular-nums">
                {formatTimecode(proj.durationSec)}
              </span>
            </div>
            <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
              <div className="space-y-1.5">
                {editingId === proj.id ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      className="input-studio flex-1 rounded px-2 py-1 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void onRenameProject(proj.id, draftName);
                        setEditingId(null);
                      }}
                      className="text-xs text-[#B7F36B] font-medium"
                    >
                      Save
                    </button>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">{proj.name}</h3>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(proj.id);
                        setDraftName(proj.name);
                      }}
                      className="text-xs text-[#6C7484] hover:text-white shrink-0"
                    >
                      Rename
                    </button>
                  </div>
                )}
                <p className="text-xs text-[#A0A7B4] font-mono tabular-nums">
                  {proj.width}×{proj.height} · {proj.fps} fps · {formatBytes(proj.fileSizeBytes)}
                </p>
                <p className="text-xs text-[#A0A7B4]">
                  {getLanguageByCode(proj.sourceLanguage).name} → {proj.targetLanguages.map((c) => getLanguageByCode(c).name).join(', ')}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#1A202B]">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectProject(proj.id, 'language-studio')}
                    className="px-3 py-1.5 rounded-md bg-[#1C2230] text-xs font-medium text-white hover:bg-[#252D3F]"
                  >
                    Translate
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectProject(proj.id, 'subtitle-studio')}
                    className="px-3 py-1.5 rounded-md border border-[#252B36] text-xs text-[#A0A7B4] hover:text-white"
                  >
                    Subtitles
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectProject(proj.id, 'preview-sync')}
                    className="px-3 py-1.5 rounded-md border border-[#252B36] text-xs text-[#A0A7B4] hover:text-white"
                  >
                    Preview
                  </button>
                </div>
                <button
                  type="button"
                  aria-label={`Delete project ${proj.name}`}
                  onClick={() => void onDeleteProject(proj.id)}
                  className="p-1.5 text-[#6C7484] hover:text-red-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
