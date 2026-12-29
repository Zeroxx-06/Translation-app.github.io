import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FolderOutput,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { VideoPreviewPlayer } from './VideoPreviewPlayer';
import { ActiveLogoGraphic, STUDIO_PRESET_CLEAN_URL } from './LogoMark';
import {
  ATTACHED_STUDIO_LOGO,
  DEFAULT_STUDIO_SETTINGS,
  STUDIO_LANGUAGES,
  STUDIO_VOICES,
  getLanguageByCode,
} from '../data/catalog';
import { calculateWatermarkGeometry, formatBytes, formatTimecode } from '../utils/studioMath';
import { studioApi } from '../utils/api';
import type {
  AiOperatingMode,
  AudioMixMode,
  ExportFormat,
  ExportPreset,
  ExportQuality,
  ExportResolution,
  PageId,
  ProcessingJob,
  StoredLogoEntry,
  StudioProject,
  StudioSettings,
  SubtitleExportMode,
  WatermarkBlendMode,
  WatermarkPositionPreset,
  WatermarkPreset,
  WatermarkSettings,
} from '../types/studio';

type ToastFn = (msg: string, tone?: 'info' | 'success' | 'error') => void;

const POSITION_OPTIONS: Array<{ value: WatermarkPositionPreset; label: string }> = [
  { value: 'top-right', label: 'Top Right (Default)' },
  { value: 'top-left', label: 'Top Left' },
  { value: 'bottom-right', label: 'Bottom Right' },
  { value: 'bottom-left', label: 'Bottom Left' },
  { value: 'center', label: 'Center' },
  { value: 'custom', label: 'Custom X / Y' },
];

const BLEND_MODE_OPTIONS: Array<{ value: WatermarkBlendMode; label: string }> = [
  { value: 'normal', label: 'Normal' },
  { value: 'overlay', label: 'Overlay' },
  { value: 'screen', label: 'Screen' },
  { value: 'softlight', label: 'Soft Light' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'lighten', label: 'Lighten' },
];

const QUICK_SIZE_PRESETS = [
  { label: '2%', value: 2 },
  { label: '3%', value: 3 },
  { label: '4%', value: 4 },
  { label: '6% Std', value: 6 },
  { label: '8%', value: 8 },
  { label: '12%', value: 12 },
  { label: '18%', value: 18 },
  { label: '24%', value: 24 },
];

function AccordionSection({
  id,
  number,
  title,
  summary,
  open,
  onToggle,
  children,
}: {
  id: string;
  number: number;
  title: string;
  summary: string;
  open: boolean;
  onToggle: (id: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="panel-hairline rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => onToggle(id)}
        className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#141923] transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-6 h-6 rounded-md bg-[#1A202B] border border-[#252B36] text-[11px] font-mono text-[#B7F36B] flex items-center justify-center shrink-0">
            {number}
          </span>
          <span className="text-sm font-semibold text-white truncate">{title}</span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-xs text-[#A0A7B4] font-mono hidden sm:inline truncate max-w-[220px]">
            {summary}
          </span>
          {open ? (
            <ChevronDown className="w-4 h-4 text-[#A0A7B4]" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#A0A7B4]" />
          )}
        </div>
      </button>
      {open && <div className="px-5 pb-5 pt-3 border-t border-[#1A202B] space-y-4">{children}</div>}
    </div>
  );
}

export function VideoExportSettingsView({
  projects,
  activeProject,
  jobs,
  settings,
  onSaveSettings,
  onSaveProject,
  onUploadLogo,
  onReprocessLogo,
  onRemoveLogo,
  onEnqueue,
  onCancelJob,
  onNavigate,
  onToast,
}: {
  projects: StudioProject[];
  activeProject: StudioProject | null;
  jobs: ProcessingJob[];
  settings: StudioSettings;
  onSaveSettings: (patch: Partial<StudioSettings>) => Promise<void>;
  onSaveProject: (id: string, patch: Partial<StudioProject>) => Promise<void>;
  onUploadLogo: (file: File) => Promise<void>;
  onReprocessLogo: (payload: { target?: 'active' | 'studio_preset'; tolerance?: number; removeBackground?: boolean }) => Promise<void>;
  onRemoveLogo: () => Promise<void>;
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
    outputSubdir?: string;
    subtitleMode: SubtitleExportMode;
    watermarkEnabled: boolean;
    skipTts: boolean;
  }) => Promise<void>;
  onCancelJob: (id: string) => Promise<void>;
  onNavigate: (page: PageId) => void;
  onToast: ToastFn;
}) {
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    format: true,
    resolution: true,
    fps: false,
    quality: false,
    videoBitrate: false,
    audioQuality: false,
    subtitles: false,
    originalAudio: false,
    translatedVoice: false,
    aiProcessing: false,
    logoWatermark: true,
    outputFolder: false,
    exportPreview: true,
  });

  const [aspectMode, setAspectMode] = useState<'16/9' | '9/16' | '1/1' | '4/3'>('16/9');
  const [showGuides, setShowGuides] = useState(true);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [processingBg, setProcessingBg] = useState(false);
  const [logos, setLogos] = useState<StoredLogoEntry[]>([]);
  const [aiModeLabel, setAiModeLabel] = useState<AiOperatingMode>('auto');
  const [selectedLang, setSelectedLang] = useState(activeProject?.activeTargetLanguage || 'ne');
  const [skipTts, setSkipTts] = useState(false);
  const [startingExport, setStartingExport] = useState(false);
  const [wmPresetName, setWmPresetName] = useState('');
  const [exportPresetName, setExportPresetName] = useState('');

  const wm = settings.watermark;

  useEffect(() => {
    void studioApi
      .getLogoGallery()
      .then((res) => setLogos(res.logos))
      .catch(() => {});
    void studioApi
      .getAiSettings()
      .then((res) => setAiModeLabel(res.routing.mode))
      .catch(() => {});
  }, [wm.logoFilename, wm.processedLogoFilename]);

  const toggleSection = (id: string) => {
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const updateWm = (patch: Partial<WatermarkSettings>) => {
    void onSaveSettings({ watermark: { ...wm, ...patch } });
  };

  const handleUploadLogoFile = async (file: File | undefined) => {
    if (!file) return;
    setUploadingLogo(true);
    try {
      await onUploadLogo(file);
      onToast(`Uploaded logo "${file.name}".`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Logo upload failed.', 'error');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSelectGalleryLogo = (entry: StoredLogoEntry) => {
    updateWm({
      enabled: true,
      logoMode: 'uploaded',
      logoFilename: entry.filename,
      logoUrl: entry.url,
      processedLogoFilename: entry.isClean ? `clean_${entry.filename.replace(/\.[^.]+$/, '')}.png` : null,
      processedLogoUrl: entry.cleanedUrl,
      logoWidth: entry.width || wm.logoWidth,
      logoHeight: entry.height || wm.logoHeight,
    });
    onToast(`Selected "${entry.filename}" as active export watermark.`, 'success');
  };

  const handleSaveWatermarkPreset = () => {
    const name = wmPresetName.trim();
    if (!name) {
      onToast('Enter a watermark preset name.', 'error');
      return;
    }
    const preset: WatermarkPreset = {
      id: `wm_${Date.now().toString(36)}`,
      name,
      builtIn: false,
      settings: {
        enabled: wm.enabled,
        positionPreset: wm.positionPreset,
        customXPercent: wm.customXPercent,
        customYPercent: wm.customYPercent,
        widthPercent: wm.widthPercent,
        opacity: wm.opacity,
        marginInchesRef: wm.marginInchesRef,
        marginTopInches: wm.marginTopInches,
        marginRightInches: wm.marginRightInches,
        marginBottomInches: wm.marginBottomInches,
        marginLeftInches: wm.marginLeftInches,
        shadowEnabled: wm.shadowEnabled,
        shadowOpacity: wm.shadowOpacity,
        outlineEnabled: wm.outlineEnabled,
        outlineWidthPx: wm.outlineWidthPx,
        outlineColor: wm.outlineColor,
        bgBoxEnabled: wm.bgBoxEnabled,
        bgBoxColor: wm.bgBoxColor,
        bgBoxOpacity: wm.bgBoxOpacity,
        bgBoxPaddingPx: wm.bgBoxPaddingPx,
        bgBoxRadiusPx: wm.bgBoxRadiusPx,
        contrast: wm.contrast,
        brightness: wm.brightness,
        blendMode: wm.blendMode,
      },
    };
    const nextList = [...(settings.watermarkPresets || DEFAULT_STUDIO_SETTINGS.watermarkPresets || []), preset];
    void onSaveSettings({ watermarkPresets: nextList });
    setWmPresetName('');
    onToast(`Saved watermark preset "${name}".`, 'success');
  };

  const handleApplyWatermarkPreset = (preset: WatermarkPreset) => {
    updateWm({ ...preset.settings });
    onToast(`Applied watermark preset "${preset.name}".`, 'success');
  };

  const handleSaveExportPreset = () => {
    const name = exportPresetName.trim();
    if (!name) {
      onToast('Enter an export preset name.', 'error');
      return;
    }
    const preset: ExportPreset = {
      id: `exp_${Date.now().toString(36)}`,
      name,
      format: settings.defaultVideoFormat,
      resolution: settings.defaultOutputResolution,
      quality: settings.defaultQuality,
      videoBitrateKbps: settings.defaultVideoBitrateKbps,
      audioBitrateKbps: settings.defaultAudioBitrateKbps,
      preserveFrameRate: settings.preserveFrameRate,
      targetFps: settings.defaultTargetFps,
      subtitleMode: settings.defaultSubtitleMode,
      watermarkEnabled: wm.enabled,
    };
    const next = [...(settings.exportPresets || DEFAULT_STUDIO_SETTINGS.exportPresets || []), preset];
    void onSaveSettings({ exportPresets: next });
    setExportPresetName('');
    onToast(`Saved export preset "${name}".`, 'success');
  };

  const handleApplyExportPreset = (preset: ExportPreset) => {
    void onSaveSettings({
      defaultVideoFormat: preset.format,
      defaultOutputResolution: preset.resolution,
      defaultQuality: preset.quality,
      defaultVideoBitrateKbps: preset.videoBitrateKbps,
      defaultAudioBitrateKbps: preset.audioBitrateKbps,
      preserveFrameRate: preset.preserveFrameRate,
      defaultTargetFps: preset.targetFps,
      defaultSubtitleMode: preset.subtitleMode,
      watermark: { ...wm, enabled: preset.watermarkEnabled },
    });
    onToast(`Loaded export preset "${preset.name}".`, 'success');
  };

  const handleStartExport = async () => {
    const proj = activeProject || projects[0];
    if (!proj) {
      onToast('Import or select a video project first.', 'error');
      return;
    }
    setStartingExport(true);
    try {
      const langs = wm.applyAllLanguages && proj.targetLanguages.length > 0 ? proj.targetLanguages : [selectedLang];
      const cleanedSubdir = settings.outputFolderLabel
        .replace(/^\.\/data\/exports\/?/, '')
        .replace(/^data\/exports\/?/, '')
        .trim();
      await onEnqueue({
        projectId: proj.id,
        targetLanguages: langs,
        voiceId: settings.defaultVoiceId,
        format: settings.defaultVideoFormat,
        resolution: settings.defaultOutputResolution,
        quality: settings.defaultQuality,
        videoBitrateKbps: settings.defaultVideoBitrateKbps,
        audioBitrateKbps: settings.defaultAudioBitrateKbps,
        targetFps: settings.preserveFrameRate ? undefined : settings.defaultTargetFps,
        outputSubdir: cleanedSubdir || undefined,
        subtitleMode: settings.defaultSubtitleMode,
        watermarkEnabled: wm.enabled,
        skipTts,
      });
      onToast(`Started export for ${langs.map((l) => getLanguageByCode(l).name).join(', ')}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to start export.', 'error');
    } finally {
      setStartingExport(false);
    }
  };

  const handleResetAllExportSettings = () => {
    void onSaveSettings({
      defaultVideoFormat: DEFAULT_STUDIO_SETTINGS.defaultVideoFormat,
      defaultOutputResolution: DEFAULT_STUDIO_SETTINGS.defaultOutputResolution,
      defaultQuality: DEFAULT_STUDIO_SETTINGS.defaultQuality,
      defaultVideoBitrateKbps: DEFAULT_STUDIO_SETTINGS.defaultVideoBitrateKbps,
      defaultAudioBitrateKbps: DEFAULT_STUDIO_SETTINGS.defaultAudioBitrateKbps,
      preserveFrameRate: DEFAULT_STUDIO_SETTINGS.preserveFrameRate,
      defaultTargetFps: DEFAULT_STUDIO_SETTINGS.defaultTargetFps,
      defaultSubtitleMode: DEFAULT_STUDIO_SETTINGS.defaultSubtitleMode,
      outputFolderLabel: DEFAULT_STUDIO_SETTINGS.outputFolderLabel,
      watermark: {
        ...DEFAULT_STUDIO_SETTINGS.watermark,
        logoMode: wm.logoMode,
        logoFilename: wm.logoFilename,
        logoUrl: wm.logoUrl,
        processedLogoFilename: wm.processedLogoFilename,
        processedLogoUrl: wm.processedLogoUrl,
        logoWidth: wm.logoWidth,
        logoHeight: wm.logoHeight,
      },
    });
    onToast('Reset video export & watermark settings to FOREVER defaults.', 'info');
  };

  const activeRunningJob = jobs.find((j) =>
    ['waiting', 'extracting_audio', 'transcribing', 'translating', 'generating_voice', 'synchronizing_audio', 'rendering_video', 'verifying_output'].includes(j.status)
  );

  const previewDims =
    aspectMode === '9/16'
      ? { w: 1080, h: 1920 }
      : aspectMode === '1/1'
        ? { w: 1080, h: 1080 }
        : aspectMode === '4/3'
          ? { w: 1440, h: 1080 }
          : { w: 1920, h: 1080 };

  const wmGeo = calculateWatermarkGeometry({
    frameWidth: previewDims.w,
    frameHeight: previewDims.h,
    logoNaturalWidth: wm.logoWidth || 960,
    logoNaturalHeight: wm.logoHeight || 220,
    widthPercent: wm.widthPercent,
    marginInchesRef: wm.marginInchesRef,
    positionPreset: wm.positionPreset,
    customXPercent: wm.customXPercent,
    customYPercent: wm.customYPercent,
    marginTopInches: wm.marginTopInches,
    marginRightInches: wm.marginRightInches,
    marginBottomInches: wm.marginBottomInches,
    marginLeftInches: wm.marginLeftInches,
    lockAspectRatio: wm.lockAspectRatio,
    heightPercentOverride: wm.heightPercentOverride,
    autoScale: wm.autoScale,
    minDimensionPx: wm.minDimensionPx,
    maxDimensionPx: wm.maxDimensionPx,
  });

  const exportPresets = settings.exportPresets || DEFAULT_STUDIO_SETTINGS.exportPresets || [];
  const watermarkPresets = settings.watermarkPresets || DEFAULT_STUDIO_SETTINGS.watermarkPresets || [];

  return (
    <div className="space-y-6">
      {/* Top Action Bar & Preset Strip */}
      <div className="panel-hairline rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">Video Export Settings & Logo Studio</h2>
            <p className="text-xs text-[#A0A7B4]">
              Configure container format, resolution, bitrate, audio mix, subtitles, and permanent video logo branding.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setOpenSections((p) => ({ ...p, exportPreview: true }));
                previewContainerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="px-3.5 py-2 rounded-lg border border-[#252B36] text-xs font-medium text-white hover:border-[#B7F36B] whitespace-nowrap"
            >
              Preview Export
            </button>
            <button
              type="button"
              onClick={handleResetAllExportSettings}
              className="px-3.5 py-2 rounded-lg border border-[#252B36] text-xs text-[#A0A7B4] hover:text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Settings
            </button>
            {activeRunningJob && (
              <button
                type="button"
                onClick={() => void onCancelJob(activeRunningJob.id)}
                className="px-3.5 py-2 rounded-lg border border-amber-400/50 text-xs text-amber-300 hover:bg-amber-400/10 flex items-center gap-1 whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" /> Cancel Export
              </button>
            )}
            <button
              type="button"
              disabled={startingExport || !activeProject}
              onClick={() => void handleStartExport()}
              className="btn-accent px-4 py-2 rounded-lg text-xs flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {startingExport ? 'Queueing...' : 'Start Export'}
            </button>
          </div>
        </div>

        {/* Target Language & Preset Selector */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-3 border-t border-[#1A202B] items-center">
          <div className="lg:col-span-5 flex flex-wrap items-center gap-2">
            <span className="text-xs text-[#A0A7B4]">Export Presets:</span>
            {exportPresets.map((ep) => (
              <button
                key={ep.id}
                type="button"
                onClick={() => handleApplyExportPreset(ep)}
                className="px-2.5 py-1 rounded-md border border-[#252B36] bg-[#0B0E14] text-xs text-white hover:border-[#B7F36B]"
              >
                {ep.name}
              </button>
            ))}
          </div>
          <div className="lg:col-span-4 flex items-center gap-2">
            <input
              type="text"
              value={exportPresetName}
              onChange={(e) => setExportPresetName(e.target.value)}
              placeholder="Save preset name..."
              className="input-studio flex-1 rounded-md px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={handleSaveExportPreset}
              className="px-3 py-1.5 rounded-md border border-[#252B36] text-xs text-[#B7F36B] hover:border-[#B7F36B] flex items-center gap-1 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" /> Save Export Preset
            </button>
          </div>
          <div className="lg:col-span-3 flex items-center justify-end gap-2">
            <select
              aria-label="Target export language"
              value={selectedLang}
              onChange={(e) => setSelectedLang(e.target.value)}
              className="input-studio rounded-md px-2.5 py-1.5 text-xs"
            >
              {STUDIO_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>{l.name}</option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-xs text-[#A0A7B4] cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={skipTts}
                onChange={(e) => setSkipTts(e.target.checked)}
                className="accent-[#B7F36B]"
              />
              Fast render
            </label>
          </div>
        </div>
      </div>

      {/* Main Split: 13 Sections on Left (7 cols), Sticky Live Preview on Right (5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-3">
          {/* 1. Video Format */}
          <AccordionSection
            id="format"
            number={1}
            title="Video Format"
            summary={(settings.defaultVideoFormat || 'mp4').toUpperCase()}
            open={openSections.format}
            onToggle={toggleSection}
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(['mp4', 'mov', 'mkv', 'webm'] as ExportFormat[]).map((fmt) => {
                const active = (settings.defaultVideoFormat || 'mp4') === fmt;
                return (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => void onSaveSettings({ defaultVideoFormat: fmt })}
                    className={`p-3 rounded-lg border text-left transition-colors ${
                      active
                        ? 'border-[#B7F36B] bg-[#B7F36B]/12 text-white'
                        : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4] hover:text-white'
                    }`}
                  >
                    <div className="text-sm font-mono font-bold">{fmt.toUpperCase()}</div>
                    <div className="text-[11px] opacity-80">
                      {fmt === 'mp4' ? 'H.264 / AAC' : fmt === 'mov' ? 'QuickTime H.264' : fmt === 'mkv' ? 'Matroska H.264' : 'VP9 / Opus'}
                    </div>
                  </button>
                );
              })}
            </div>
          </AccordionSection>

          {/* 2. Resolution */}
          <AccordionSection
            id="resolution"
            number={2}
            title="Resolution"
            summary={settings.defaultOutputResolution.toUpperCase()}
            open={openSections.resolution}
            onToggle={toggleSection}
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { v: 'source', label: 'Original' },
                  { v: '720p', label: '720p HD' },
                  { v: '1080p', label: '1080p Full HD' },
                  { v: '4k', label: '4K UHD' },
                ] as const
              ).map((r) => (
                <button
                  key={r.v}
                  type="button"
                  onClick={() => void onSaveSettings({ defaultOutputResolution: r.v })}
                  className={`py-2.5 px-3 rounded-lg border text-xs font-medium transition-colors ${
                    settings.defaultOutputResolution === r.v
                      ? 'border-[#B7F36B] bg-[#B7F36B]/12 text-white'
                      : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4] hover:text-white'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </AccordionSection>

          {/* 3. Frame Rate (FPS) */}
          <AccordionSection
            id="fps"
            number={3}
            title="Frame Rate (FPS)"
            summary={settings.preserveFrameRate ? 'Original FPS' : `${settings.defaultTargetFps || 30} fps`}
            open={openSections.fps}
            onToggle={toggleSection}
          >
            <label className="flex items-center justify-between text-sm text-white cursor-pointer">
              <span>Preserve original source frame rate</span>
              <input
                type="checkbox"
                checked={settings.preserveFrameRate}
                onChange={(e) => void onSaveSettings({ preserveFrameRate: e.target.checked })}
                className="accent-[#B7F36B]"
              />
            </label>
            {!settings.preserveFrameRate && (
              <div className="grid grid-cols-4 gap-2">
                {[24, 25, 30, 60].map((fps) => (
                  <button
                    key={fps}
                    type="button"
                    onClick={() => void onSaveSettings({ defaultTargetFps: fps })}
                    className={`py-2 rounded-lg border text-xs font-mono ${
                      (settings.defaultTargetFps || 30) === fps
                        ? 'border-[#B7F36B] bg-[#B7F36B]/12 text-white'
                        : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4]'
                    }`}
                  >
                    {fps} fps
                  </button>
                ))}
              </div>
            )}
          </AccordionSection>

          {/* 4. Video Quality */}
          <AccordionSection
            id="quality"
            number={4}
            title="Video Quality"
            summary={settings.defaultQuality === 'high' ? 'High (CRF 20)' : 'Standard (CRF 25)'}
            open={openSections.quality}
            onToggle={toggleSection}
          >
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  { v: 'high', title: 'High Quality', desc: 'CRF 20 · Broadcast crispness' },
                  { v: 'standard', title: 'Standard Balanced', desc: 'CRF 25 · Faster export & smaller file' },
                ] as const
              ).map((q) => (
                <button
                  key={q.v}
                  type="button"
                  onClick={() => void onSaveSettings({ defaultQuality: q.v })}
                  className={`p-3 rounded-lg border text-left ${
                    settings.defaultQuality === q.v
                      ? 'border-[#B7F36B] bg-[#B7F36B]/12 text-white'
                      : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4]'
                  }`}
                >
                  <div className="text-xs font-semibold text-white">{q.title}</div>
                  <div className="text-[11px] opacity-80 mt-0.5">{q.desc}</div>
                </button>
              ))}
            </div>
          </AccordionSection>

          {/* 5. Video Bitrate */}
          <AccordionSection
            id="videoBitrate"
            number={5}
            title="Video Bitrate"
            summary={`${settings.defaultVideoBitrateKbps} kbps`}
            open={openSections.videoBitrate}
            onToggle={toggleSection}
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-[#A0A7B4]">
                <span>Target Video Bitrate</span>
                <span className="font-mono text-white">{settings.defaultVideoBitrateKbps} kbps</span>
              </div>
              <input
                type="range"
                min={1500}
                max={25000}
                step={500}
                value={settings.defaultVideoBitrateKbps}
                onChange={(e) => void onSaveSettings({ defaultVideoBitrateKbps: Number(e.target.value) })}
                className="w-full accent-[#B7F36B]"
              />
            </div>
          </AccordionSection>

          {/* 6. Audio Quality */}
          <AccordionSection
            id="audioQuality"
            number={6}
            title="Audio Quality"
            summary={`${settings.defaultAudioBitrateKbps} kbps`}
            open={openSections.audioQuality}
            onToggle={toggleSection}
          >
            <div className="grid grid-cols-4 gap-2">
              {[128, 192, 256, 320].map((kbps) => (
                <button
                  key={kbps}
                  type="button"
                  onClick={() => void onSaveSettings({ defaultAudioBitrateKbps: kbps })}
                  className={`py-2 rounded-lg border text-xs font-mono ${
                    settings.defaultAudioBitrateKbps === kbps
                      ? 'border-[#B7F36B] bg-[#B7F36B]/12 text-white'
                      : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4]'
                  }`}
                >
                  {kbps} kbps
                </button>
              ))}
            </div>
          </AccordionSection>

          {/* 7. Subtitle Settings */}
          <AccordionSection
            id="subtitles"
            number={7}
            title="Subtitle Settings"
            summary={settings.defaultSubtitleMode.replace('_', ' ')}
            open={openSections.subtitles}
            onToggle={toggleSection}
          >
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { v: 'burned_in', label: 'Burned-In' },
                  { v: 'sidecar', label: 'SRT / VTT / ASS' },
                  { v: 'none', label: 'None' },
                ] as const
              ).map((m) => (
                <button
                  key={m.v}
                  type="button"
                  onClick={() => void onSaveSettings({ defaultSubtitleMode: m.v })}
                  className={`py-2 px-3 rounded-lg border text-xs ${
                    settings.defaultSubtitleMode === m.v
                      ? 'border-[#B7F36B] bg-[#B7F36B]/12 text-white'
                      : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('subtitle-studio')}
              className="text-xs text-[#B7F36B] hover:underline"
            >
              Customize subtitle font, size & position in Subtitle Studio →
            </button>
          </AccordionSection>

          {/* 8. Original Audio Preservation */}
          <AccordionSection
            id="originalAudio"
            number={8}
            title="Original Audio Preservation"
            summary={activeProject ? activeProject.audioMix.mode.replace('_', ' ') : 'keep music'}
            open={openSections.originalAudio}
            onToggle={toggleSection}
          >
            {activeProject ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { v: 'keep_music', label: 'Keep Background Music' },
                      { v: 'keep_ambient', label: 'Keep Ambient Audio' },
                      { v: 'mix_original', label: 'Mix Original + Voice' },
                      { v: 'replace_dialogue', label: 'Replace Original Audio' },
                    ] as Array<{ v: AudioMixMode; label: string }>
                  ).map((mode) => (
                    <button
                      key={mode.v}
                      type="button"
                      onClick={() =>
                        void onSaveProject(activeProject.id, {
                          audioMix: { ...activeProject.audioMix, mode: mode.v },
                        })
                      }
                      className={`py-2 px-3 rounded-lg border text-xs text-left ${
                        activeProject.audioMix.mode === mode.v
                          ? 'border-[#B7F36B] bg-[#B7F36B]/12 text-white'
                          : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4]'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
                <label className="flex items-center justify-between text-xs text-white cursor-pointer">
                  <span>Automatic background ducking under translated speech</span>
                  <input
                    type="checkbox"
                    checked={activeProject.audioMix.duckingEnabled}
                    onChange={(e) =>
                      void onSaveProject(activeProject.id, {
                        audioMix: { ...activeProject.audioMix, duckingEnabled: e.target.checked },
                      })
                    }
                    className="accent-[#B7F36B]"
                  />
                </label>
              </div>
            ) : (
              <p className="text-xs text-[#6C7484]">Select a project to configure audio stem mixing.</p>
            )}
          </AccordionSection>

          {/* 9. Translated Voice Settings */}
          <AccordionSection
            id="translatedVoice"
            number={9}
            title="Translated Voice Settings"
            summary={STUDIO_VOICES.find((v) => v.id === settings.defaultVoiceId)?.name || 'Kore'}
            open={openSections.translatedVoice}
            onToggle={toggleSection}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1 text-[#A0A7B4]">
                <span>Default Narration Voice</span>
                <select
                  value={settings.defaultVoiceId}
                  onChange={(e) => void onSaveSettings({ defaultVoiceId: e.target.value })}
                  className="input-studio w-full rounded-lg px-2.5 py-2 text-xs"
                >
                  {STUDIO_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.gender} · {v.narrationType})
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-[#A0A7B4]">
                <span>Speech Speed: <strong className="text-white font-mono">{settings.defaultSpeechSpeed.toFixed(2)}x</strong></span>
                <input
                  type="range"
                  min={0.75}
                  max={1.3}
                  step={0.05}
                  value={settings.defaultSpeechSpeed}
                  onChange={(e) => void onSaveSettings({ defaultSpeechSpeed: Number(e.target.value) })}
                  className="w-full accent-[#B7F36B]"
                />
              </label>
            </div>
          </AccordionSection>

          {/* 10. AI Processing Mode */}
          <AccordionSection
            id="aiProcessing"
            number={10}
            title="AI Processing Mode"
            summary={aiModeLabel.toUpperCase()}
            open={openSections.aiProcessing}
            onToggle={toggleSection}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-[#A0A7B4]">
                Active AI routing mode: <strong className="text-[#B7F36B] font-mono">{aiModeLabel.toUpperCase()}</strong>
              </p>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="px-3 py-1.5 rounded-lg border border-[#252B36] text-xs text-white hover:border-[#B7F36B]"
              >
                Open AI Mode & Providers →
              </button>
            </div>
          </AccordionSection>

          {/* 11. COMPLETE VIDEO LOGO & WATERMARK SETTINGS */}
          <AccordionSection
            id="logoWatermark"
            number={11}
            title="Logo & Watermark Settings"
            summary={wm.enabled ? `${wm.widthPercent}% · ${wm.positionPreset || 'top-right'} · ${Math.round(wm.opacity * 100)}%` : 'Disabled'}
            open={openSections.logoWatermark}
            onToggle={toggleSection}
          >
            {/* Master Switches */}
            <div className="space-y-2.5 pb-3 border-b border-[#1A202B]">
              <label className="flex items-center justify-between text-sm text-white cursor-pointer">
                <span className="font-medium">Include FOREVER logo in exported video</span>
                <input
                  type="checkbox"
                  checked={wm.enabled}
                  onChange={(e) => updateWm({ enabled: e.target.checked })}
                  className="w-4 h-4 accent-[#B7F36B]"
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-center justify-between text-xs text-[#A0A7B4] cursor-pointer">
                  <span>Apply to all exported languages</span>
                  <input
                    type="checkbox"
                    checked={wm.applyAllLanguages !== false}
                    onChange={(e) => updateWm({ applyAllLanguages: e.target.checked })}
                    className="accent-[#B7F36B]"
                  />
                </label>
                <label className="flex items-center justify-between text-xs text-[#A0A7B4] cursor-pointer">
                  <span>Apply to all videos in batch</span>
                  <input
                    type="checkbox"
                    checked={wm.applyByDefault !== false}
                    onChange={(e) => updateWm({ applyByDefault: e.target.checked })}
                    className="accent-[#B7F36B]"
                  />
                </label>
              </div>
            </div>

            {/* Logo Source & Gallery */}
            <div className="space-y-3 pb-3 border-b border-[#1A202B]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">Logo File & Gallery (PNG, SVG, JPG, WEBP)</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={uploadingLogo}
                    onClick={() => logoInputRef.current?.click()}
                    className="btn-accent px-3 py-1.5 rounded-md text-xs flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingLogo ? 'Uploading...' : wm.logoMode === 'uploaded' ? 'Replace Logo' : 'Upload Logo'}
                  </button>
                  {wm.logoMode !== 'wordmark' && (
                    <button
                      type="button"
                      onClick={() => void onRemoveLogo()}
                      className="px-2.5 py-1.5 rounded-md border border-[#252B36] text-xs text-[#A0A7B4] hover:text-red-400"
                    >
                      Remove Logo
                    </button>
                  )}
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept=".png,.jpg,.jpeg,.svg,.webp"
                    className="hidden"
                    onChange={(e) => void handleUploadLogoFile(e.target.files?.[0])}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    updateWm({
                      logoMode: 'wordmark',
                      logoFilename: null,
                      logoUrl: null,
                      processedLogoFilename: null,
                      processedLogoUrl: null,
                      logoWidth: 1600,
                      logoHeight: 360,
                    })
                  }
                  className={`p-2 rounded-lg border text-center space-y-1 ${
                    wm.logoMode === 'wordmark'
                      ? 'border-[#B7F36B] bg-[#B7F36B]/10'
                      : 'border-[#252B36] bg-[#0B0E14]'
                  }`}
                >
                  <div className="h-10 flex items-center justify-center font-display font-bold text-xs tracking-widest text-white">
                    FOREVER
                  </div>
                  <p className="text-[10px] text-[#A0A7B4] truncate">FOREVER Wordmark</p>
                </button>

                <button
                  type="button"
                  disabled={processingBg}
                  onClick={() => {
                    setProcessingBg(true);
                    void onReprocessLogo({
                      target: 'studio_preset',
                      removeBackground: wm.removeBackground !== false,
                      tolerance: wm.bgTolerance ?? 30,
                    }).finally(() => setProcessingBg(false));
                  }}
                  className={`p-2 rounded-lg border text-center space-y-1 ${
                    wm.logoMode === 'studio_preset'
                      ? 'border-[#B7F36B] bg-[#B7F36B]/10'
                      : 'border-[#252B36] bg-[#0B0E14]'
                  }`}
                >
                  <img
                    src={wm.removeBackground !== false ? STUDIO_PRESET_CLEAN_URL : ATTACHED_STUDIO_LOGO.url}
                    alt="Studio graphic preset"
                    className="h-10 w-full object-contain"
                    onError={(e) => {
                      e.currentTarget.src = ATTACHED_STUDIO_LOGO.url;
                    }}
                  />
                  <p className="text-[10px] text-[#A0A7B4] truncate">Studio Graphic</p>
                </button>

                {logos.slice(0, 6).map((entry) => (
                  <button
                    key={entry.filename}
                    type="button"
                    onClick={() => handleSelectGalleryLogo(entry)}
                    className={`p-2 rounded-lg border text-center space-y-1 ${
                      wm.logoFilename === entry.filename
                        ? 'border-[#B7F36B] bg-[#B7F36B]/10'
                        : 'border-[#252B36] bg-[#0B0E14]'
                    }`}
                  >
                    <img
                      src={entry.cleanedUrl || entry.url}
                      alt={entry.filename}
                      className="h-10 w-full object-contain"
                    />
                    <p className="text-[10px] text-[#A0A7B4] truncate">{entry.filename}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Position & Safe Margins */}
            <div className="space-y-3 pb-3 border-b border-[#1A202B]">
              <p className="text-xs font-semibold text-white">Position & Margins (1920×1080 @ 96 PPI Reference)</p>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                {POSITION_OPTIONS.map((pos) => {
                  const active = (wm.positionPreset || 'top-right') === pos.value;
                  return (
                    <button
                      key={pos.value}
                      type="button"
                      onClick={() => updateWm({ positionPreset: pos.value })}
                      className={`py-1.5 px-2 rounded text-[11px] border transition-colors ${
                        active
                          ? 'border-[#B7F36B] bg-[#B7F36B]/15 text-[#B7F36B] font-semibold'
                          : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4] hover:text-white'
                      }`}
                    >
                      {pos.label.replace(' (Default)', '')}
                    </button>
                  );
                })}
              </div>

              {(wm.positionPreset || 'top-right') === 'custom' && (
                <div className="grid grid-cols-2 gap-3 text-xs text-[#A0A7B4]">
                  <label className="space-y-1">
                    <span>Horizontal X: <strong className="text-white font-mono">{wm.customXPercent ?? 80}%</strong></span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={wm.customXPercent ?? 80}
                      onChange={(e) => updateWm({ customXPercent: Number(e.target.value) })}
                      className="w-full accent-[#B7F36B]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span>Vertical Y: <strong className="text-white font-mono">{wm.customYPercent ?? 10}%</strong></span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={wm.customYPercent ?? 10}
                      onChange={(e) => updateWm({ customYPercent: Number(e.target.value) })}
                      className="w-full accent-[#B7F36B]"
                    />
                  </label>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-[#A0A7B4]">
                {(
                  [
                    { key: 'marginTopInches', label: 'Top Margin (in)' },
                    { key: 'marginRightInches', label: 'Right Margin (in)' },
                    { key: 'marginBottomInches', label: 'Bottom Margin (in)' },
                    { key: 'marginLeftInches', label: 'Left Margin (in)' },
                  ] as const
                ).map((m) => (
                  <label key={m.key} className="space-y-1">
                    <span>{m.label}</span>
                    <input
                      type="number"
                      min={0}
                      max={4}
                      step={0.125}
                      value={wm[m.key] ?? wm.marginInchesRef}
                      onChange={(e) => {
                        const val = Math.min(4, Math.max(0, Number(e.target.value) || 0));
                        updateWm({
                          [m.key]: val,
                          ...(m.key === 'marginTopInches' || m.key === 'marginRightInches'
                            ? { marginInchesRef: val }
                            : {}),
                        });
                      }}
                      className="input-studio w-full rounded px-2 py-1 text-xs font-mono tabular-nums"
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* Size & Scaling */}
            <div className="space-y-3 pb-3 border-b border-[#1A202B]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">
                  Logo Size: <span className="text-[#B7F36B] font-mono">{wm.widthPercent}%</span> (2%–35%)
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    aria-label="Manual logo width percentage"
                    min={2}
                    max={35}
                    step={0.5}
                    value={wm.widthPercent}
                    onChange={(e) =>
                      updateWm({ widthPercent: Math.min(35, Math.max(2, Number(e.target.value) || 2)) })
                    }
                    className="input-studio w-16 rounded px-2 py-1 text-xs font-mono tabular-nums text-right"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateWm({
                        widthPercent: 6,
                        lockAspectRatio: true,
                        heightPercentOverride: null,
                        autoScale: true,
                      })
                    }
                    className="text-xs text-[#A0A7B4] hover:text-[#B7F36B]"
                  >
                    Reset Size (6%)
                  </button>
                </div>
              </div>

              <input
                type="range"
                aria-label="Logo width slider"
                min={2}
                max={35}
                step={0.5}
                value={wm.widthPercent}
                onChange={(e) => updateWm({ widthPercent: Number(e.target.value) })}
                className="w-full accent-[#B7F36B]"
              />

              <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                {QUICK_SIZE_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => updateWm({ widthPercent: p.value })}
                    className={`py-1 rounded text-[11px] font-mono border ${
                      Math.abs(wm.widthPercent - p.value) < 0.1
                        ? 'border-[#B7F36B] bg-[#B7F36B]/15 text-[#B7F36B]'
                        : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-white pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wm.lockAspectRatio !== false}
                    onChange={(e) => updateWm({ lockAspectRatio: e.target.checked })}
                    className="accent-[#B7F36B]"
                  />
                  Lock Aspect Ratio
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wm.autoScale !== false}
                    onChange={(e) => updateWm({ autoScale: e.target.checked })}
                    className="accent-[#B7F36B]"
                  />
                  Auto-Scale by Resolution
                </label>
                <div className="flex items-center gap-2 text-[#A0A7B4]">
                  <span>Min/Max px:</span>
                  <input
                    type="number"
                    min={12}
                    max={200}
                    value={wm.minDimensionPx ?? 24}
                    onChange={(e) => updateWm({ minDimensionPx: Number(e.target.value) || 24 })}
                    className="input-studio w-14 rounded px-1.5 py-0.5 text-xs font-mono"
                  />
                  <input
                    type="number"
                    min={100}
                    max={1200}
                    value={wm.maxDimensionPx ?? 640}
                    onChange={(e) => updateWm({ maxDimensionPx: Number(e.target.value) || 640 })}
                    className="input-studio w-16 rounded px-1.5 py-0.5 text-xs font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Opacity, Shadow, Outline, Background Removal, Contrast, Blend & Optional Box */}
            <div className="space-y-3 pb-3 border-b border-[#1A202B]">
              <p className="text-xs font-semibold text-white">Appearance, Transparency & Overlay Blending</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-[#A0A7B4]">
                <label className="space-y-1">
                  <span>Opacity: <strong className="text-white font-mono">{Math.round(wm.opacity * 100)}%</strong></span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={wm.opacity}
                    onChange={(e) => updateWm({ opacity: Number(e.target.value) })}
                    className="w-full accent-[#B7F36B]"
                  />
                </label>
                <label className="space-y-1">
                  <span>Contrast: <strong className="text-white font-mono">{Math.round((wm.contrast ?? 1) * 100)}%</strong></span>
                  <input
                    type="range"
                    min={0.5}
                    max={2.5}
                    step={0.05}
                    value={wm.contrast ?? 1}
                    onChange={(e) => updateWm({ contrast: Number(e.target.value) })}
                    className="w-full accent-[#B7F36B]"
                  />
                </label>
                <label className="space-y-1">
                  <span>Brightness: <strong className="text-white font-mono">{Math.round((wm.brightness ?? 1) * 100)}%</strong></span>
                  <input
                    type="range"
                    min={0.5}
                    max={1.8}
                    step={0.05}
                    value={wm.brightness ?? 1}
                    onChange={(e) => updateWm({ brightness: Number(e.target.value) })}
                    className="w-full accent-[#B7F36B]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                {BLEND_MODE_OPTIONS.map((b) => (
                  <button
                    key={b.value}
                    type="button"
                    onClick={() => updateWm({ blendMode: b.value })}
                    className={`py-1.5 rounded text-[11px] border ${
                      (wm.blendMode || 'normal') === b.value
                        ? 'border-[#B7F36B] bg-[#B7F36B]/15 text-[#B7F36B]'
                        : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4]'
                    }`}
                  >
                    {b.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <label className="flex items-center justify-between text-xs text-white cursor-pointer">
                  <span>Auto-remove logo background</span>
                  <input
                    type="checkbox"
                    checked={wm.removeBackground !== false}
                    disabled={processingBg}
                    onChange={(e) => {
                      setProcessingBg(true);
                      void onReprocessLogo({
                        target: 'active',
                        removeBackground: e.target.checked,
                        tolerance: wm.bgTolerance ?? 30,
                      }).finally(() => setProcessingBg(false));
                    }}
                    className="accent-[#B7F36B]"
                  />
                </label>
                {wm.removeBackground !== false && (
                  <label className="flex items-center gap-2 text-xs text-[#A0A7B4]">
                    <span>Sensitivity ({wm.bgTolerance ?? 30})</span>
                    <input
                      type="range"
                      min={5}
                      max={80}
                      value={wm.bgTolerance ?? 30}
                      onChange={(e) => updateWm({ bgTolerance: Number(e.target.value) })}
                      className="flex-1 accent-[#B7F36B]"
                    />
                  </label>
                )}
              </div>

              {/* Drop Shadow & Outline */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="space-y-1.5">
                  <label className="flex items-center justify-between text-xs text-white cursor-pointer">
                    <span>Drop shadow</span>
                    <input
                      type="checkbox"
                      checked={wm.shadowEnabled}
                      onChange={(e) => updateWm({ shadowEnabled: e.target.checked })}
                      className="accent-[#B7F36B]"
                    />
                  </label>
                  {wm.shadowEnabled && (
                    <input
                      type="range"
                      aria-label="Shadow opacity"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={wm.shadowOpacity ?? 0.45}
                      onChange={(e) => updateWm({ shadowOpacity: Number(e.target.value) })}
                      className="w-full accent-[#B7F36B]"
                    />
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="flex items-center justify-between text-xs text-white cursor-pointer">
                    <span>Logo outline stroke</span>
                    <input
                      type="checkbox"
                      checked={Boolean(wm.outlineEnabled)}
                      onChange={(e) => updateWm({ outlineEnabled: e.target.checked })}
                      className="accent-[#B7F36B]"
                    />
                  </label>
                  {wm.outlineEnabled && (
                    <div className="flex items-center gap-2 text-xs">
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={wm.outlineWidthPx ?? 2}
                        onChange={(e) => updateWm({ outlineWidthPx: Number(e.target.value) || 2 })}
                        className="input-studio w-14 rounded px-2 py-0.5 font-mono"
                      />
                      <span className="text-[#6C7484]">px</span>
                      <input
                        type="color"
                        aria-label="Outline color"
                        value={wm.outlineColor || '#000000'}
                        onChange={(e) => updateWm({ outlineColor: e.target.value })}
                        className="w-7 h-6 rounded bg-transparent border border-[#252B36]"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Optional Background Box (Strictly OFF by default) */}
              <div className="pt-2 space-y-2">
                <label className="flex items-center justify-between text-xs text-white cursor-pointer">
                  <span>Optional background badge box (Off by default)</span>
                  <input
                    type="checkbox"
                    checked={Boolean(wm.bgBoxEnabled)}
                    onChange={(e) => updateWm({ bgBoxEnabled: e.target.checked })}
                    className="accent-[#B7F36B]"
                  />
                </label>
                {wm.bgBoxEnabled && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-[#A0A7B4]">
                    <label className="space-y-1">
                      <span>Box Color</span>
                      <input
                        type="color"
                        value={wm.bgBoxColor || '#080A0F'}
                        onChange={(e) => updateWm({ bgBoxColor: e.target.value })}
                        className="w-full h-7 rounded bg-transparent border border-[#252B36]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span>Box Opacity</span>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={wm.bgBoxOpacity ?? 0.65}
                        onChange={(e) => updateWm({ bgBoxOpacity: Number(e.target.value) })}
                        className="w-full accent-[#B7F36B]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span>Padding (px)</span>
                      <input
                        type="number"
                        min={0}
                        max={48}
                        value={wm.bgBoxPaddingPx ?? 12}
                        onChange={(e) => updateWm({ bgBoxPaddingPx: Number(e.target.value) || 0 })}
                        className="input-studio w-full rounded px-2 py-1 font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span>Radius (px)</span>
                      <input
                        type="number"
                        min={0}
                        max={32}
                        value={wm.bgBoxRadiusPx ?? 8}
                        onChange={(e) => updateWm({ bgBoxRadiusPx: Number(e.target.value) || 0 })}
                        className="input-studio w-full rounded px-2 py-1 font-mono"
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>

            {/* Timing & Watermark Presets */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-white">Display Timing</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => updateWm({ timingMode: 'entire_video' })}
                    className={`px-2.5 py-1 rounded border ${
                      (wm.timingMode || 'entire_video') === 'entire_video'
                        ? 'border-[#B7F36B] text-[#B7F36B]'
                        : 'border-[#252B36] text-[#A0A7B4]'
                    }`}
                  >
                    Entire Video
                  </button>
                  <button
                    type="button"
                    onClick={() => updateWm({ timingMode: 'range' })}
                    className={`px-2.5 py-1 rounded border ${
                      wm.timingMode === 'range'
                        ? 'border-[#B7F36B] text-[#B7F36B]'
                        : 'border-[#252B36] text-[#A0A7B4]'
                    }`}
                  >
                    Time Range
                  </button>
                </div>
              </div>
              {wm.timingMode === 'range' && (
                <div className="grid grid-cols-2 gap-3 text-xs text-[#A0A7B4]">
                  <label className="space-y-1">
                    <span>Start second</span>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={wm.startSec ?? 0}
                      onChange={(e) => updateWm({ startSec: Math.max(0, Number(e.target.value) || 0) })}
                      className="input-studio w-full rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span>End second</span>
                    <input
                      type="number"
                      min={0.5}
                      step={0.5}
                      value={wm.endSec ?? (activeProject?.durationSec || 12)}
                      onChange={(e) => updateWm({ endSec: Math.max(0.5, Number(e.target.value) || 12) })}
                      className="input-studio w-full rounded px-2 py-1 font-mono"
                    />
                  </label>
                </div>
              )}

              <div className="pt-2 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-[#B7F36B]" /> Watermark Presets
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={wmPresetName}
                      onChange={(e) => setWmPresetName(e.target.value)}
                      placeholder="Custom preset..."
                      className="input-studio rounded px-2 py-1 text-xs w-32"
                    />
                    <button
                      type="button"
                      onClick={handleSaveWatermarkPreset}
                      className="px-2.5 py-1 rounded border border-[#252B36] text-xs text-[#B7F36B]"
                    >
                      Save
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {watermarkPresets.map((wp) => (
                    <div key={wp.id} className="inline-flex items-center rounded border border-[#252B36] bg-[#0B0E14]">
                      <button
                        type="button"
                        onClick={() => handleApplyWatermarkPreset(wp)}
                        className="px-2.5 py-1 text-xs text-white hover:text-[#B7F36B]"
                      >
                        {wp.name}
                      </button>
                      {!wp.builtIn && (
                        <button
                          type="button"
                          aria-label={`Delete watermark preset ${wp.name}`}
                          onClick={() =>
                            void onSaveSettings({
                              watermarkPresets: watermarkPresets.filter((x) => x.id !== wp.id),
                            })
                          }
                          className="pr-2 text-[#6C7484] hover:text-red-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </AccordionSection>

          {/* 12. Output Folder & File Naming */}
          <AccordionSection
            id="outputFolder"
            number={12}
            title="Output Folder & File Naming"
            summary={settings.outputFolderLabel}
            open={openSections.outputFolder}
            onToggle={toggleSection}
          >
            <label className="space-y-1.5 block text-xs text-[#A0A7B4]">
              <span className="flex items-center gap-1.5">
                <FolderOutput className="w-3.5 h-3.5 text-[#B7F36B]" /> Export destination folder (relative to local studio exports)
              </span>
              <input
                type="text"
                value={settings.outputFolderLabel}
                onChange={(e) => void onSaveSettings({ outputFolderLabel: e.target.value })}
                className="input-studio w-full rounded-lg px-3 py-2 text-xs font-mono"
              />
            </label>
          </AccordionSection>
        </div>

        {/* 13. Export Preview Column */}
        <div ref={previewContainerRef} className="xl:col-span-5 space-y-4 xl:sticky xl:top-20">
          <AccordionSection
            id="exportPreview"
            number={13}
            title="Live Export & Logo Preview"
            summary={`${previewDims.w}×${previewDims.h}`}
            open={openSections.exportPreview}
            onToggle={toggleSection}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {(['16/9', '9/16', '1/1', '4/3'] as const).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setAspectMode(ratio)}
                    className={`px-2.5 py-1 rounded text-xs font-mono ${
                      aspectMode === ratio
                        ? 'bg-[#B7F36B] text-[#080A0F] font-semibold'
                        : 'bg-[#0B0E14] border border-[#252B36] text-[#A0A7B4]'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-1.5 text-xs text-[#A0A7B4] cursor-pointer">
                <input
                  type="checkbox"
                  checked={showGuides}
                  onChange={(e) => setShowGuides(e.target.checked)}
                  className="accent-[#B7F36B]"
                />
                Safe guides
              </label>
            </div>

            <VideoPreviewPlayer
              src={activeProject?.sourceMediaUrl || '/api/media/sample/forever_himalaya_sample.mp4'}
              poster={activeProject?.thumbnailUrl || '/src/assets/images/thumb_himalaya_doc_1798555907691.jpg'}
              videoWidth={previewDims.w}
              videoHeight={previewDims.h}
              durationSec={activeProject?.durationSec || 12}
              segments={activeProject?.segments || []}
              activeSubtitleLangText={activeProject?.translationsByLang?.[selectedLang]}
              subtitleStyle={activeProject?.subtitleStyle}
              showSubtitles={settings.defaultSubtitleMode !== 'none'}
              watermark={wm}
              showGuides={showGuides}
              aspectOverride={aspectMode}
            />

            <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums pt-1">
              <div className="p-2.5 rounded-lg bg-[#0B0E14] border border-[#252B36]">
                <p className="text-[#6C7484] font-sans">Logo Render Pixels</p>
                <p className="text-white mt-0.5">{wmGeo.logoWidthPx}×{wmGeo.logoHeightPx} px</p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#0B0E14] border border-[#252B36]">
                <p className="text-[#6C7484] font-sans">Canvas Coordinates</p>
                <p className="text-[#B7F36B] mt-0.5">X:{wmGeo.xPx} · Y:{wmGeo.yPx}</p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#0B0E14] border border-[#252B36]">
                <p className="text-[#6C7484] font-sans">Top / Right Inset</p>
                <p className="text-white mt-0.5">{wmGeo.insetTopPx}px / {wmGeo.insetRightPx}px</p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#0B0E14] border border-[#252B36]">
                <p className="text-[#6C7484] font-sans">Active Logo Graphic</p>
                <div className="h-5 mt-0.5 flex items-center">
                  <ActiveLogoGraphic watermark={wm} applyEffects className="max-h-5 max-w-[110px]" />
                </div>
              </div>
            </div>

            {activeProject && (
              <div className="text-xs text-[#A0A7B4] flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1A202B]">
                <span>Source: {activeProject.name}</span>
                <span className="font-mono">
                  {formatTimecode(activeProject.durationSec)} · {formatBytes(activeProject.fileSizeBytes)}
                </span>
              </div>
            )}
          </AccordionSection>
        </div>
      </div>
    </div>
  );
}
