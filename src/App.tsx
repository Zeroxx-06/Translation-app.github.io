import { useCallback, useEffect, useState } from 'react';
import {
  Captions,
  Download,
  FileAudio,
  Film,
  FolderUp,
  History,
  Home,
  Info,
  Languages,
  Layers,
  Menu,
  Mic,
  PlusCircle,
  Settings,
  Sliders,
  SlidersHorizontal,
  Stamp,
  Users,
  X,
} from 'lucide-react';
import { ForeverWordmark } from './components/LogoMark';
import {
  BatchTranslationView,
  HomeView,
  ImportView,
  LibraryView,
  NewTranslationView,
} from './components/StudioViewsPrimary';
import {
  LanguageStudioView,
  MultiSpeakerView,
  TranscriptEditorView,
  VoiceStudioView,
} from './components/StudioViewsLanguageVoice';
import {
  ExportCenterView,
  HistoryView,
  PreviewSyncView,
  SubtitleStudioView,
} from './components/StudioViewsPostExport';
import { VideoExportSettingsView } from './components/VideoExportSettingsView';
import {
  AboutView,
  LogoWatermarkView,
  SettingsView,
} from './components/StudioViewsSettings';
import { DEFAULT_STUDIO_SETTINGS } from './data/catalog';
import { studioApi, type HistoryEvent } from './utils/api';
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
  SystemCapabilities,
} from './types/studio';

interface NavItem {
  id: PageId;
  label: string;
  icon: typeof Home;
  group: 'Workspace' | 'Localization' | 'Output' | 'System';
}

const NAV_ITEMS: NavItem[] = [
  { id: 'home', label: 'Home', icon: Home, group: 'Workspace' },
  { id: 'new-translation', label: 'New Translation', icon: PlusCircle, group: 'Workspace' },
  { id: 'import', label: 'Video Import', icon: FolderUp, group: 'Workspace' },
  { id: 'batch', label: 'Batch Translation', icon: Layers, group: 'Workspace' },
  { id: 'library', label: 'Video Library', icon: Film, group: 'Workspace' },

  { id: 'language-studio', label: 'Language Studio', icon: Languages, group: 'Localization' },
  { id: 'transcript-editor', label: 'Transcript Editor', icon: FileAudio, group: 'Localization' },
  { id: 'voice-studio', label: 'Voice Studio', icon: Mic, group: 'Localization' },
  { id: 'multi-speaker', label: 'Multi-Speaker', icon: Users, group: 'Localization' },
  { id: 'subtitle-studio', label: 'Subtitle Studio', icon: Captions, group: 'Localization' },

  { id: 'preview-sync', label: 'Preview & Sync', icon: SlidersHorizontal, group: 'Output' },
  { id: 'export-settings', label: 'Video Export Settings', icon: Sliders, group: 'Output' },
  { id: 'export-center', label: 'Export Center', icon: Download, group: 'Output' },
  { id: 'history', label: 'History', icon: History, group: 'Output' },

  { id: 'logo-watermark', label: 'Logo & Watermark', icon: Stamp, group: 'System' },
  { id: 'settings', label: 'Settings', icon: Settings, group: 'System' },
  { id: 'about', label: 'About FOREVER', icon: Info, group: 'System' },
];

const NAV_GROUPS: Array<NavItem['group']> = ['Workspace', 'Localization', 'Output', 'System'];

const PAGE_TITLES: Record<PageId, string> = {
  home: 'Dashboard',
  'new-translation': 'New Translation',
  import: 'Video Import',
  batch: 'Batch Translation',
  library: 'Video Library',
  'language-studio': 'Language Studio',
  'transcript-editor': 'Transcript Editor',
  'voice-studio': 'Voice Studio',
  'multi-speaker': 'Multi-Speaker Dubbing',
  'subtitle-studio': 'Subtitle Studio',
  'preview-sync': 'Preview & Synchronization',
  'export-settings': 'Video Export Settings',
  'export-center': 'Export Center',
  history: 'Processing History',
  'logo-watermark': 'Logo & Watermark',
  settings: 'Settings',
  about: 'About FOREVER',
};

const EMPTY_STATS: DashboardStats = {
  totalVideosProcessed: 0,
  totalTranslatedMinutes: 0,
  totalProjects: 0,
  activeJobs: 0,
  failedJobs: 0,
  totalExports: 0,
  diskFreeBytes: 0,
  diskTotalBytes: 0,
};

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
}

export default function App() {
  const [page, setPage] = useState<PageId>('home');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [stats, setStats] = useState<DashboardStats>(EMPTY_STATS);
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [jobs, setJobs] = useState<ProcessingJob[]>([]);
  const [queuePaused, setQueuePaused] = useState(false);
  const [outputs, setOutputs] = useState<ExportedOutput[]>([]);
  const [history, setHistory] = useState<HistoryEvent[]>([]);
  const [settings, setSettings] = useState<StudioSettings>(DEFAULT_STUDIO_SETTINGS);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now();
    setToast({ id, text, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 4500);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [cap, dash, projRes, jobRes, outRes, histRes, setRes] = await Promise.all([
        studioApi.getCapabilities(),
        studioApi.getDashboard(),
        studioApi.getProjects(),
        studioApi.getJobs(),
        studioApi.getOutputs(),
        studioApi.getHistory(),
        studioApi.getSettings(),
      ]);
      setCapabilities(cap);
      setStats(dash.stats);
      setProjects(projRes.projects);
      setJobs(jobRes.jobs);
      setQueuePaused(jobRes.queuePaused);
      setOutputs(outRes.outputs);
      setHistory(histRes.events);
      setSettings(setRes.settings);
      setActiveProjectId((curr) =>
        curr && projRes.projects.some((p) => p.id === curr)
          ? curr
          : projRes.projects[0]?.id || ''
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to reach FOREVER backend.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Poll backend queue when jobs are active
  useEffect(() => {
    const hasActive = jobs.some((j) =>
      ['waiting', 'extracting_audio', 'transcribing', 'translating', 'generating_voice', 'synchronizing_audio', 'rendering_video', 'verifying_output'].includes(j.status)
    );
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      void Promise.all([
        studioApi.getJobs(),
        studioApi.getDashboard(),
        studioApi.getOutputs(),
        studioApi.getHistory(),
      ]).then(([jobRes, dash, outRes, histRes]) => {
        setJobs(jobRes.jobs);
        setQueuePaused(jobRes.queuePaused);
        setStats(dash.stats);
        setOutputs(outRes.outputs);
        setHistory(histRes.events);
      }).catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [jobs]);

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0] || null;

  const navigate = (nextPage: PageId) => {
    setPage(nextPage);
    setMobileNavOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectProject = (id: string, nextPage?: PageId) => {
    setActiveProjectId(id);
    if (nextPage) navigate(nextPage);
  };

  const handleSaveProject = async (id: string, patch: Partial<StudioProject>) => {
    const res = await studioApi.updateProject(id, patch);
    setProjects((prev) => prev.map((p) => (p.id === id ? res.project : p)));
  };

  const handleDeleteProject = async (id: string) => {
    await studioApi.deleteProject(id);
    setProjects((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (activeProjectId === id) setActiveProjectId(next[0]?.id || '');
      return next;
    });
    showToast('Project removed from library.', 'info');
    void refreshAll();
  };

  const handleUploadCompleted = (project: StudioProject) => {
    setProjects((prev) => [project, ...prev.filter((p) => p.id !== project.id)]);
    setActiveProjectId(project.id);
    void refreshAll();
  };

  const handleEnqueue = async (payload: {
    projectId: string;
    targetLanguages: string[];
    voiceId: string;
    format?: ExportFormat;
    resolution: ExportResolution;
    quality: ExportQuality;
    videoBitrateKbps?: number;
    audioBitrateKbps?: number;
    targetFps?: number;
    outputSubdir?: string;
    subtitleMode: SubtitleExportMode;
    watermarkEnabled: boolean;
    skipTts: boolean;
  }) => {
    const res = await studioApi.enqueueJobs(payload);
    setJobs((prev) => [...res.jobs, ...prev]);
    void refreshAll();
  };

  const handleEnqueueBatch = async (payload: {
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
  }) => {
    const res = await studioApi.enqueueBatch(payload);
    setJobs((prev) => [...res.jobs, ...prev]);
    void refreshAll();
  };

  const handleSaveSettings = async (patch: Partial<StudioSettings>) => {
    const res = await studioApi.updateSettings(patch);
    setSettings(res.settings);
  };

  const handleUploadLogo = async (file: File) => {
    const res = await studioApi.uploadLogo(file);
    setSettings(res.settings);
    void refreshAll();
  };

  const handleRemoveLogo = async () => {
    const res = await studioApi.removeLogo();
    setSettings(res.settings);
    showToast('Reverted to temporary FOREVER wordmark.', 'info');
  };

  const handleReprocessLogo = async (payload: {
    target?: 'active' | 'studio_preset';
    tolerance?: number;
    removeBackground?: boolean;
  }) => {
    const res = await studioApi.reprocessLogo(payload);
    setSettings(res.settings);
  };

  const renderNavContent = () => (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 border-b border-[#1A202B] flex items-center justify-between shrink-0">
        <button type="button" onClick={() => navigate('home')} className="flex items-center gap-2.5 text-left">
          <ForeverWordmark className="text-lg" />
        </button>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 text-[#A0A7B4] hover:text-white"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav aria-label="Studio navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group} className="space-y-1">
            <p className="px-3 pb-1 text-[11px] font-medium text-[#6C7484]">{group}</p>
            {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
              const Icon = item.icon;
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#B7F36B]/12 text-[#B7F36B] font-medium'
                      : 'text-[#A0A7B4] hover:text-white hover:bg-[#161B25]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#080A0F] text-white flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[248px] shrink-0 bg-[#0B0E14] border-r border-[#252B36] sticky top-0 h-screen">
        {renderNavContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[260px] bg-[#0B0E14] border-r border-[#252B36] h-full shadow-2xl">
            {renderNavContent()}
          </div>
          <button
            type="button"
            aria-label="Dismiss navigation backdrop"
            className="flex-1 bg-black/70"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Contextual Header */}
        <header className="h-16 px-4 sm:px-6 border-b border-[#252B36] bg-[#080A0F]/95 backdrop-blur sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg text-[#A0A7B4] hover:text-white hover:bg-[#161B25]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-[#6C7484] hidden sm:inline whitespace-nowrap">FOREVER Studio</span>
              <span className="text-[#252B36] hidden sm:inline" aria-hidden="true">/</span>
              <h1 className="font-semibold text-white truncate">{PAGE_TITLES[page]}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {page !== 'new-translation' && page !== 'home' && (
              <button
                type="button"
                onClick={() => navigate('new-translation')}
                className="btn-accent px-4 py-2 rounded-lg text-xs sm:text-sm whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                New Translation
              </button>
            )}
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 animate-pulse">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-32 rounded-xl bg-[#11151D] border border-[#252B36]" />
              ))}
            </div>
          ) : page === 'home' ? (
            <HomeView
              stats={stats}
              projects={projects}
              jobs={jobs}
              outputs={outputs}
              geminiConfigured={Boolean(capabilities?.geminiConfigured)}
              onNavigate={navigate}
              onSelectProject={handleSelectProject}
            />
          ) : page === 'new-translation' ? (
            <NewTranslationView
              projects={projects}
              activeProjectId={activeProjectId}
              settings={settings}
              geminiConfigured={Boolean(capabilities?.geminiConfigured)}
              onSelectProject={(id) => setActiveProjectId(id)}
              onEnqueue={handleEnqueue}
              onNavigate={navigate}
              onToast={showToast}
            />
          ) : page === 'import' ? (
            <ImportView
              projects={projects}
              onUploadCompleted={handleUploadCompleted}
              onSelectProject={handleSelectProject}
              onDeleteProject={handleDeleteProject}
              onNavigate={navigate}
              onToast={showToast}
            />
          ) : page === 'batch' ? (
            <BatchTranslationView
              projects={projects}
              jobs={jobs}
              queuePaused={queuePaused}
              settings={settings}
              onEnqueueBatch={handleEnqueueBatch}
              onTogglePause={async () => {
                const res = queuePaused ? await studioApi.resumeQueue() : await studioApi.pauseQueue();
                setQueuePaused(res.queuePaused);
                showToast(res.queuePaused ? 'Queue paused.' : 'Queue resumed.', 'info');
              }}
              onCancelJob={async (id) => {
                await studioApi.cancelJob(id);
                void refreshAll();
              }}
              onRetryJob={async (id) => {
                await studioApi.retryJob(id);
                showToast('Retrying job in queue.', 'info');
                void refreshAll();
              }}
              onDeleteJob={async (id) => {
                await studioApi.deleteJob(id);
                void refreshAll();
              }}
              onToast={showToast}
            />
          ) : page === 'library' ? (
            <LibraryView
              projects={projects}
              onSelectProject={handleSelectProject}
              onRenameProject={async (id, name) => {
                await handleSaveProject(id, { name });
                showToast('Project renamed.', 'success');
              }}
              onDeleteProject={handleDeleteProject}
              onNavigate={navigate}
            />
          ) : page === 'language-studio' ? (
            <LanguageStudioView
              project={activeProject}
              geminiConfigured={Boolean(capabilities?.geminiConfigured)}
              onSaveProject={handleSaveProject}
              onToast={showToast}
            />
          ) : page === 'transcript-editor' ? (
            <TranscriptEditorView
              project={activeProject}
              geminiConfigured={Boolean(capabilities?.geminiConfigured)}
              onSaveProject={handleSaveProject}
              onToast={showToast}
            />
          ) : page === 'voice-studio' ? (
            <VoiceStudioView
              geminiConfigured={Boolean(capabilities?.geminiConfigured)}
              onToast={showToast}
            />
          ) : page === 'multi-speaker' ? (
            <MultiSpeakerView
              project={activeProject}
              geminiConfigured={Boolean(capabilities?.geminiConfigured)}
              onSaveProject={handleSaveProject}
              onToast={showToast}
            />
          ) : page === 'subtitle-studio' ? (
            <SubtitleStudioView
              project={activeProject}
              settings={settings}
              onSaveProject={handleSaveProject}
              onToast={showToast}
            />
          ) : page === 'preview-sync' ? (
            <PreviewSyncView
              project={activeProject}
              settings={settings}
              onSaveProject={handleSaveProject}
            />
          ) : page === 'export-settings' ? (
            <VideoExportSettingsView
              projects={projects}
              activeProject={activeProject}
              jobs={jobs}
              settings={settings}
              onSaveSettings={handleSaveSettings}
              onSaveProject={handleSaveProject}
              onUploadLogo={handleUploadLogo}
              onReprocessLogo={handleReprocessLogo}
              onRemoveLogo={handleRemoveLogo}
              onEnqueue={handleEnqueue}
              onCancelJob={async (id) => {
                await studioApi.cancelJob(id);
                void refreshAll();
              }}
              onNavigate={navigate}
              onToast={showToast}
            />
          ) : page === 'export-center' ? (
            <ExportCenterView
              outputs={outputs}
              onDeleteOutput={async (id) => {
                await studioApi.deleteOutput(id);
                showToast('Export deleted.', 'info');
                void refreshAll();
              }}
            />
          ) : page === 'history' ? (
            <HistoryView events={history} />
          ) : page === 'logo-watermark' ? (
            <LogoWatermarkView
              settings={settings}
              sampleProject={activeProject}
              onSaveSettings={handleSaveSettings}
              onUploadLogo={handleUploadLogo}
              onReprocessLogo={handleReprocessLogo}
              onRemoveLogo={handleRemoveLogo}
              onToast={showToast}
            />
          ) : page === 'settings' ? (
            <SettingsView
              settings={settings}
              capabilities={capabilities}
              onSaveSettings={handleSaveSettings}
              onCleanupTemp={async () => {
                const res = await studioApi.cleanupTemp();
                showToast(`Cleaned ${res.removed} temporary cache items.`, 'success');
                void refreshAll();
              }}
              onNavigate={navigate}
              onToast={showToast}
            />
          ) : (
            <AboutView />
          )}
        </main>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl border text-sm shadow-2xl ${
            toast.tone === 'error'
              ? 'bg-[#1D1214] border-red-500/50 text-red-200'
              : toast.tone === 'success'
                ? 'bg-[#141D12] border-[#B7F36B]/50 text-[#E9FCD1]'
                : 'bg-[#161B25] border-[#252B36] text-white'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
