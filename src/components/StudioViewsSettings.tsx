import { useRef, useState } from 'react';
import { Activity, CheckCircle2, RotateCcw, Trash2, Upload, AlertTriangle } from 'lucide-react';
import { VideoPreviewPlayer } from './VideoPreviewPlayer';
import { ActiveLogoGraphic, STUDIO_PRESET_CLEAN_URL } from './LogoMark';
import { AiProviderManagerView } from './AiProviderManagerView';
import { ATTACHED_STUDIO_LOGO, DEFAULT_STUDIO_SETTINGS, STUDIO_LANGUAGES, STUDIO_VOICES } from '../data/catalog';
import { calculateWatermarkGeometry, formatBytes } from '../utils/studioMath';
import { studioApi } from '../utils/api';
import type {
  ExportResolution,
  PageId,
  StudioProject,
  StudioSettings,
  SystemCapabilities,
  SystemDiagnostics,
  TranslationStyle,
  WatermarkBlendMode,
  WatermarkPositionPreset,
} from '../types/studio';

const BLEND_MODE_OPTIONS: Array<{ value: WatermarkBlendMode; label: string }> = [
  { value: 'normal', label: 'Normal' },
  { value: 'overlay', label: 'Overlay' },
  { value: 'screen', label: 'Screen' },
  { value: 'softlight', label: 'Soft Light' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'lighten', label: 'Lighten' },
];

type ToastFn = (msg: string, tone?: 'info' | 'success' | 'error') => void;

/* -------------------------------------------------------------------------- */
/*                               14. SETTINGS                                 */
/* -------------------------------------------------------------------------- */
export function SettingsView({
  settings,
  capabilities,
  onSaveSettings,
  onCleanupTemp,
  onNavigate,
  onToast,
}: {
  settings: StudioSettings;
  capabilities: SystemCapabilities | null;
  onSaveSettings: (patch: Partial<StudioSettings>) => Promise<void>;
  onCleanupTemp: () => Promise<void>;
  onNavigate?: (page: PageId) => void;
  onToast: ToastFn;
}) {
  const [tab, setTab] = useState<'general' | 'ai'>('general');
  const [diagnostics, setDiagnostics] = useState<SystemDiagnostics | null>(null);
  const [testingConn, setTestingConn] = useState(false);

  const runDiagnostics = async () => {
    setTestingConn(true);
    try {
      const [diag, ping] = await Promise.all([
        studioApi.getDiagnostics(),
        studioApi.pingUploads(),
      ]);
      setDiagnostics({
        ...diag,
        uploadEndpointHealthy: diag.uploadEndpointHealthy && ping.ok,
      });
      onToast(
        diag.readyToProcess
          ? 'All upload, storage, database, and FFmpeg checks passed.'
          : 'Diagnostics completed with warnings. See details below.',
        diag.readyToProcess ? 'success' : 'error'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Backend connection test failed.', 'error');
    } finally {
      setTestingConn(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Settings Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#252B36] pb-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('general')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              tab === 'general'
                ? 'border-[#B7F36B] bg-[#B7F36B]/15 text-[#B7F36B]'
                : 'border-[#252B36] bg-[#11151D] text-[#A0A7B4] hover:text-white'
            }`}
          >
            General & Upload Diagnostics
          </button>
          <button
            type="button"
            onClick={() => setTab('ai')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              tab === 'ai'
                ? 'border-[#B7F36B] bg-[#B7F36B]/15 text-[#B7F36B]'
                : 'border-[#252B36] bg-[#11151D] text-[#A0A7B4] hover:text-white'
            }`}
          >
            AI Mode & Providers
          </button>
        </div>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('export-settings')}
            className="text-xs text-[#B7F36B] hover:underline"
          >
            Open Video Export Settings →
          </button>
        )}
      </div>

      {tab === 'ai' ? (
        <AiProviderManagerView onToast={onToast} />
      ) : (
        <div className="space-y-6">
          {/* Upload & System Diagnostics Panel */}
          <div className="panel-hairline rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#B7F36B]" />
                  Upload & System Diagnostics
                </h2>
                <p className="text-xs text-[#A0A7B4]">
                  Verify live backend connectivity, 8 MB chunked upload storage, SQLite database, and FFmpeg/FFprobe binaries.
                </p>
              </div>
              <button
                type="button"
                disabled={testingConn}
                onClick={() => void runDiagnostics()}
                className="btn-accent px-4 py-2 rounded-lg text-xs whitespace-nowrap shrink-0"
              >
                {testingConn ? 'Testing Connection...' : 'TEST CONNECTION'}
              </button>
            </div>

            {diagnostics && (
              <div className="space-y-3 pt-2 border-t border-[#1A202B]">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  {[
                    { label: 'Backend Server', ok: diagnostics.backendReachable, value: diagnostics.backendReachable ? 'Reachable on port 3000' : 'Unreachable' },
                    { label: 'Chunked Upload Endpoint', ok: diagnostics.uploadEndpointHealthy, value: `${formatBytes(diagnostics.chunkSizeBytes)} chunks · max ${formatBytes(diagnostics.maxUploadBytes)}` },
                    { label: 'SQLite Database', ok: diagnostics.sqliteWritable, value: diagnostics.sqliteWritable ? 'Writable & Healthy' : 'Read/Write Error' },
                    { label: 'Uploads & Exports Folders', ok: diagnostics.uploadsDirWritable && diagnostics.exportsDirWritable, value: diagnostics.uploadsDirWritable ? 'Writable' : 'Permission Error' },
                    { label: 'FFmpeg & FFprobe', ok: diagnostics.ffmpegAvailable && diagnostics.ffprobeAvailable, value: diagnostics.ffmpegAvailable ? diagnostics.ffmpegVersion.slice(0, 42) : 'Missing' },
                    { label: 'AI Providers Ready', ok: diagnostics.aiConfiguredCount > 0, value: `${diagnostics.aiConfiguredCount} ready (${diagnostics.aiActiveMode.toUpperCase()} mode)` },
                  ].map((item) => (
                    <div key={item.label} className="p-3 rounded-lg bg-[#0B0E14] border border-[#252B36] space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[#A0A7B4]">{item.label}</span>
                        {item.ok ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#B7F36B]" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                        )}
                      </div>
                      <p className="text-white font-mono text-[11px] truncate">{item.value}</p>
                    </div>
                  ))}
                </div>
                {diagnostics.warnings.length > 0 && (
                  <div className="rounded-lg bg-[#1A1610] border border-amber-400/40 p-3 text-xs text-amber-200 space-y-1">
                    {diagnostics.warnings.map((w) => (
                      <p key={w}>• {w}</p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="panel-hairline rounded-xl p-5 space-y-4">
          <h2 className="text-base font-semibold text-white">Translation & Voice Defaults</h2>
          <div className="space-y-1.5">
            <label htmlFor="st-src-lang" className="block text-xs text-[#A0A7B4]">Default source language</label>
            <select
              id="st-src-lang"
              value={settings.defaultSourceLanguage}
              onChange={(e) => void onSaveSettings({ defaultSourceLanguage: e.target.value })}
              className="input-studio w-full rounded-lg px-3 py-2 text-sm"
            >
              {STUDIO_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>{l.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="st-style" className="block text-xs text-[#A0A7B4]">Default translation style</label>
            <select
              id="st-style"
              value={settings.defaultTranslationStyle}
              onChange={(e) => void onSaveSettings({ defaultTranslationStyle: e.target.value as TranslationStyle })}
              className="input-studio w-full rounded-lg px-3 py-2 text-sm"
            >
              <option value="natural">Natural Dubbing</option>
              <option value="documentary">Documentary</option>
              <option value="conversational">Conversational</option>
              <option value="formal">Formal</option>
              <option value="informal">Informal</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="st-voice" className="block text-xs text-[#A0A7B4]">Default voice</label>
            <select
              id="st-voice"
              value={settings.defaultVoiceId}
              onChange={(e) => void onSaveSettings({ defaultVoiceId: e.target.value })}
              className="input-studio w-full rounded-lg px-3 py-2 text-sm"
            >
              {STUDIO_VOICES.map((v) => (
                <option key={v.id} value={v.id}>{v.name} ({v.gender} · {v.locality})</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="st-terms" className="block text-xs text-[#A0A7B4]">Terminology notes to preserve</label>
            <input
              id="st-terms"
              type="text"
              defaultValue={settings.terminologyNotes}
              onBlur={(e) => {
                void onSaveSettings({ terminologyNotes: e.target.value });
                onToast('Saved terminology preferences.', 'success');
              }}
              className="input-studio w-full rounded-lg px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="panel-hairline rounded-xl p-5 space-y-4">
          <h2 className="text-base font-semibold text-white">Video Export & Storage</h2>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="st-res" className="block text-xs text-[#A0A7B4]">Default resolution</label>
              <select
                id="st-res"
                value={settings.defaultOutputResolution}
                onChange={(e) => void onSaveSettings({ defaultOutputResolution: e.target.value as ExportResolution })}
                className="input-studio w-full rounded-lg px-3 py-2 text-sm"
              >
                <option value="source">Original</option>
                <option value="720p">720p</option>
                <option value="1080p">1080p</option>
                <option value="4k">4K</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="st-vbr" className="block text-xs text-[#A0A7B4]">Video bitrate (kbps)</label>
              <input
                id="st-vbr"
                type="number"
                value={settings.defaultVideoBitrateKbps}
                onChange={(e) => void onSaveSettings({ defaultVideoBitrateKbps: Number(e.target.value) })}
                className="input-studio w-full rounded-lg px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
          </div>
          <label className="flex items-center justify-between text-sm text-white cursor-pointer">
            <span>Preserve original frame rate</span>
            <input
              type="checkbox"
              checked={settings.preserveFrameRate}
              onChange={(e) => void onSaveSettings({ preserveFrameRate: e.target.checked })}
              className="accent-[#B7F36B]"
            />
          </label>
          <label className="flex items-center justify-between text-sm text-white cursor-pointer">
            <span>Show cloud-provider transmission notices</span>
            <input
              type="checkbox"
              checked={settings.showCloudWarning}
              onChange={(e) => void onSaveSettings({ showCloudWarning: e.target.checked })}
              className="accent-[#B7F36B]"
            />
          </label>
          <div className="pt-3 border-t border-[#1A202B] flex items-center justify-between gap-3">
            <div className="text-xs text-[#A0A7B4] font-mono tabular-nums">
              Free disk: {capabilities ? formatBytes(capabilities.diskFreeBytes) : 'Checking...'}
            </div>
            <button
              type="button"
              onClick={() => void onCleanupTemp()}
              className="px-3.5 py-2 rounded-lg border border-[#252B36] text-xs font-medium text-white hover:border-[#B7F36B]"
            >
              Clean Temporary Files
            </button>
          </div>
        </div>
      </div>

      {/* Default Watermark for Every Video */}
      <div className="panel-hairline rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">Default Watermark for Every Video</h2>
            <p className="text-xs text-[#A0A7B4]">
              Automatically applies this logo size, opacity, and top-right margin to every new translation and batch export.
            </p>
          </div>
          <span className="font-mono text-xs text-[#B7F36B] tabular-nums">
            {settings.watermark.widthPercent}% width · {Math.round(settings.watermark.opacity * 100)}% opacity · {Math.round((settings.watermark.contrast ?? 1) * 100)}% contrast · {(settings.watermark.blendMode || 'normal').replace('softlight', 'soft light')}
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
          <label className="flex items-center justify-between text-sm text-white cursor-pointer">
            <span>Apply watermark to every video by default</span>
            <input
              type="checkbox"
              checked={settings.watermark.enabled && settings.watermark.applyByDefault !== false}
              onChange={(e) => {
                const checked = e.target.checked;
                void onSaveSettings({
                  watermark: { ...settings.watermark, enabled: checked, applyByDefault: checked },
                });
                onToast(
                  checked
                    ? `Default watermark enabled for every video (${settings.watermark.widthPercent}% width).`
                    : 'Default watermark turned off for new exports.',
                  'success'
                );
              }}
              className="w-4 h-4 accent-[#B7F36B]"
            />
          </label>
          <label className="block space-y-1 text-xs text-[#A0A7B4]">
            <span>Default logo width: <strong className="text-white font-mono">{settings.watermark.widthPercent}%</strong> (2%–35%)</span>
            <input
              type="range"
              min={2}
              max={35}
              step={0.5}
              value={settings.watermark.widthPercent}
              onChange={(e) =>
                void onSaveSettings({
                  watermark: { ...settings.watermark, widthPercent: Number(e.target.value) },
                })
              }
              className="w-full accent-[#B7F36B]"
            />
          </label>
        </div>
      </div>

      {/* Honest Runtime Diagnostics */}
      <div className="panel-hairline rounded-xl p-5 space-y-3">
        <h2 className="text-base font-semibold text-white">Local Engine Capabilities</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="space-y-1">
            <p className="text-[#A0A7B4]">FFmpeg / FFprobe</p>
            <p className={capabilities?.ffmpegAvailable ? 'text-[#B7F36B] font-medium' : 'text-red-400 font-medium'}>
              {capabilities?.ffmpegAvailable ? 'Installed & Active' : 'Missing'}
            </p>
          </div>
          <div className="space-y-1">
            <p className="text-[#A0A7B4]">AI Transcription / Translation / TTS</p>
            <p className={capabilities?.geminiConfigured ? 'text-[#B7F36B] font-medium' : 'text-amber-300 font-medium'}>
              {capabilities?.geminiConfigured ? 'Server-side Gemini Ready' : 'Configure Server Secret'}
            </p>
          </div>
          <div className="space-y-1">
            <p className="text-[#A0A7B4]">Python Environment</p>
            <p className="text-white font-mono">{capabilities?.pythonAvailable ? capabilities.pythonVersion : 'Not found'}</p>
          </div>
          <div className="space-y-1">
            <p className="text-[#A0A7B4]">Local Data Directory</p>
            <p className="text-white font-mono truncate">{capabilities?.dataDir || './data'}</p>
          </div>
        </div>
        <p className="text-xs text-[#6C7484]">
          Privacy notice: No user accounts, no trackers, no ads, and no automatic cloud uploads. Server AI credentials are encrypted in the local server vault or read from server environment secrets.
        </p>
      </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                           15. LOGO & WATERMARK                             */
/* -------------------------------------------------------------------------- */
export function LogoWatermarkView({
  settings,
  sampleProject,
  onSaveSettings,
  onUploadLogo,
  onReprocessLogo,
  onRemoveLogo,
  onToast,
}: {
  settings: StudioSettings;
  sampleProject: StudioProject | null;
  onSaveSettings: (patch: Partial<StudioSettings>) => Promise<void>;
  onUploadLogo: (file: File) => Promise<void>;
  onReprocessLogo: (payload: { target?: 'active' | 'studio_preset'; tolerance?: number; removeBackground?: boolean }) => Promise<void>;
  onRemoveLogo: () => Promise<void>;
  onToast: ToastFn;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [aspectMode, setAspectMode] = useState<'16/9' | '9/16' | '1/1' | '4/3'>('16/9');
  const [showGuides, setShowGuides] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [processingBg, setProcessingBg] = useState(false);

  const wm = settings.watermark;
  const updateWm = (patch: Partial<typeof wm>) => {
    void onSaveSettings({ watermark: { ...wm, ...patch } });
  };

  const runBgProcess = async (payload: { target?: 'active' | 'studio_preset'; tolerance?: number; removeBackground?: boolean }, successMsg?: string) => {
    setProcessingBg(true);
    try {
      await onReprocessLogo(payload);
      if (successMsg) onToast(successMsg, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Background cleanup failed.', 'error');
    } finally {
      setProcessingBg(false);
    }
  };

  const previewDims =
    aspectMode === '9/16'
      ? { w: 1080, h: 1920 }
      : aspectMode === '1/1'
        ? { w: 1080, h: 1080 }
        : aspectMode === '4/3'
          ? { w: 1440, h: 1080 }
          : { w: 1920, h: 1080 };

  const geo = calculateWatermarkGeometry({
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

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      await onUploadLogo(file);
      onToast('Custom FOREVER logo uploaded and saved permanently.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Logo upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {(['16/9', '9/16', '1/1', '4/3'] as const).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => setAspectMode(ratio)}
                  className={`px-3 py-1.5 rounded-md text-xs font-mono transition-colors ${
                    aspectMode === ratio ? 'bg-[#B7F36B] text-[#080A0F] font-semibold' : 'bg-[#11151D] border border-[#252B36] text-[#A0A7B4] hover:text-white'
                  }`}
                >
                  {ratio}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-xs text-[#A0A7B4] cursor-pointer">
              <input type="checkbox" checked={showGuides} onChange={(e) => setShowGuides(e.target.checked)} className="accent-[#B7F36B]" />
              Show safe inset guides
            </label>
          </div>

          <VideoPreviewPlayer
            src={sampleProject?.sourceMediaUrl || '/api/media/sample/forever_himalaya_sample.mp4'}
            poster={sampleProject?.thumbnailUrl || '/src/assets/images/thumb_himalaya_doc_1798555907691.jpg'}
            videoWidth={previewDims.w}
            videoHeight={previewDims.h}
            durationSec={sampleProject?.durationSec || 12}
            watermark={wm}
            showSubtitles={false}
            showGuides={showGuides}
            aspectOverride={aspectMode}
          />

          <div className="panel-hairline rounded-xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
            <div>
              <p className="text-[#6C7484] font-sans">Canvas Size</p>
              <p className="text-white mt-0.5">{geo.frameWidth}×{geo.frameHeight}</p>
            </div>
            <div>
              <p className="text-[#6C7484] font-sans">Top / Right Inset</p>
              <p className="text-[#B7F36B] mt-0.5">{geo.insetTopPx}px / {geo.insetRightPx}px</p>
            </div>
            <div>
              <p className="text-[#6C7484] font-sans">Logo Render Size</p>
              <p className="text-white mt-0.5">{geo.logoWidthPx}×{geo.logoHeightPx}px</p>
            </div>
            <div>
              <p className="text-[#6C7484] font-sans">Overlay Coordinates</p>
              <p className="text-white mt-0.5">X:{geo.xPx} · Y:{geo.yPx}</p>
            </div>
          </div>
        </div>

        <div className="xl:col-span-4 space-y-5">
          <div className="panel-hairline rounded-xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-white">Active FOREVER Logo</h2>
            <div className="h-24 rounded-lg bg-[#080A0F] border border-[#252B36] flex items-center justify-center p-4">
              <ActiveLogoGraphic watermark={wm} applyEffects className="max-h-16 max-w-[200px]" />
            </div>

            <div className="space-y-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => inputRef.current?.click()}
                className="btn-accent w-full py-2.5 rounded-lg text-sm flex items-center justify-center gap-2"
              >
                <Upload className="w-4 h-4" />
                {uploading ? 'Processing logo...' : wm.logoMode === 'uploaded' ? 'Replace Custom Logo' : 'Upload Logo (PNG / SVG / JPG / WEBP)'}
              </button>
              <input
                ref={inputRef}
                type="file"
                accept=".png,.jpg,.jpeg,.svg,.webp"
                className="hidden"
                onChange={(e) => void handleFile(e.target.files?.[0])}
              />
              {wm.logoMode !== 'wordmark' && (
                <button
                  type="button"
                  onClick={() => void onRemoveLogo()}
                  className="w-full py-2 rounded-lg border border-[#252B36] text-xs text-[#A0A7B4] hover:text-red-400 flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Revert to FOREVER Wordmark
                </button>
              )}
            </div>

            {/* Attached user studio graphic */}
            <div className="pt-3 border-t border-[#1A202B] space-y-2">
              <p className="text-xs font-medium text-[#E4E7EC]">Attached Studio Graphic</p>
              <div className="rounded-lg border border-[#252B36] overflow-hidden bg-[#080A0F]">
                <img
                  src={wm.removeBackground !== false ? (wm.logoMode === 'studio_preset' && wm.processedLogoUrl ? wm.processedLogoUrl : STUDIO_PRESET_CLEAN_URL) : ATTACHED_STUDIO_LOGO.url}
                  alt="Attached Jerry Studio cinematic logo"
                  referrerPolicy="no-referrer"
                  className="w-full h-16 object-contain p-1.5"
                  onError={(e) => {
                    if (e.currentTarget.src.includes('forever_studio_preset_clean.png')) {
                      e.currentTarget.src = ATTACHED_STUDIO_LOGO.url;
                    }
                  }}
                />
              </div>
              <p className="text-[11px] text-[#6C7484] leading-relaxed">
                {ATTACHED_STUDIO_LOGO.note}
              </p>
              <button
                type="button"
                disabled={processingBg}
                onClick={() =>
                  void runBgProcess(
                    {
                      target: 'studio_preset',
                      removeBackground: wm.removeBackground !== false,
                      tolerance: wm.bgTolerance ?? 30,
                    },
                    wm.removeBackground !== false
                      ? 'Attached logo background removed and applied.'
                      : 'Attached studio graphic applied.'
                  )
                }
                className="w-full py-1.5 rounded-md border border-[#252B36] text-xs text-white hover:border-[#B7F36B] disabled:opacity-60"
              >
                {processingBg ? 'Removing background...' : 'Use Attached Graphic as Watermark'}
              </button>
            </div>
          </div>

          <div className="panel-hairline rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Watermark Calibration</h2>
              <button
                type="button"
                onClick={() =>
                  updateWm({
                    ...DEFAULT_STUDIO_SETTINGS.watermark,
                    logoMode: wm.logoMode,
                    logoFilename: wm.logoFilename,
                    logoUrl: wm.logoUrl,
                    processedLogoFilename: wm.processedLogoFilename,
                    processedLogoUrl: wm.processedLogoUrl,
                    logoWidth: wm.logoWidth,
                    logoHeight: wm.logoHeight,
                  })
                }
                className="text-xs text-[#A0A7B4] hover:text-[#B7F36B] flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            </div>

            <label className="flex items-center justify-between text-sm text-white cursor-pointer">
              <span>Enable watermark in exported video</span>
              <input
                type="checkbox"
                checked={wm.enabled}
                onChange={(e) => updateWm({ enabled: e.target.checked })}
                className="accent-[#B7F36B]"
              />
            </label>

            <div className="space-y-1.5">
              <span className="block text-xs text-[#A0A7B4]">Placement preset</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { v: 'top-right', label: 'Top Right' },
                    { v: 'top-left', label: 'Top Left' },
                    { v: 'bottom-right', label: 'Bottom Right' },
                    { v: 'bottom-left', label: 'Bottom Left' },
                    { v: 'center', label: 'Center' },
                    { v: 'custom', label: 'Custom' },
                  ] as Array<{ v: WatermarkPositionPreset; label: string }>
                ).map((pos) => (
                  <button
                    key={pos.v}
                    type="button"
                    onClick={() => updateWm({ positionPreset: pos.v })}
                    className={`py-1 rounded text-[11px] border ${
                      (wm.positionPreset || 'top-right') === pos.v
                        ? 'border-[#B7F36B] bg-[#B7F36B]/15 text-[#B7F36B]'
                        : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4]'
                    }`}
                  >
                    {pos.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs text-[#A0A7B4]">
                <label htmlFor="wm-width-input">
                  Logo width: <strong className="text-white font-mono">{wm.widthPercent}%</strong> (2%–35%)
                </label>
                <div className="flex items-center gap-1">
                  <input
                    id="wm-width-input"
                    type="number"
                    min={2}
                    max={35}
                    step={0.5}
                    value={wm.widthPercent}
                    onChange={(e) => {
                      const val = Math.min(35, Math.max(2, Number(e.target.value) || 2));
                      updateWm({ widthPercent: val });
                    }}
                    className="input-studio w-16 rounded px-2 py-0.5 text-xs font-mono tabular-nums text-right"
                  />
                  <span className="text-[#6C7484]">%</span>
                </div>
              </div>
              <input
                type="range"
                aria-label="Logo width percentage"
                min={2}
                max={35}
                step={0.5}
                value={wm.widthPercent}
                onChange={(e) => updateWm({ widthPercent: Number(e.target.value) })}
                className="w-full accent-[#B7F36B]"
              />
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { label: 'Small 8%', val: 8 },
                  { label: 'Med 12%', val: 12 },
                  { label: 'Large 18%', val: 18 },
                  { label: 'XL 24%', val: 24 },
                ].map((preset) => (
                  <button
                    key={preset.val}
                    type="button"
                    onClick={() => updateWm({ widthPercent: preset.val })}
                    className={`py-1 rounded text-[11px] font-mono border transition-colors whitespace-nowrap ${
                      Math.abs(wm.widthPercent - preset.val) < 0.1
                        ? 'border-[#B7F36B] bg-[#B7F36B]/15 text-[#B7F36B]'
                        : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4] hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="block space-y-1 text-xs text-[#A0A7B4]">
              <span>Opacity: <strong className="text-white font-mono">{Math.round(wm.opacity * 100)}%</strong></span>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={wm.opacity}
                onChange={(e) => updateWm({ opacity: Number(e.target.value) })}
                className="w-full accent-[#B7F36B]"
              />
            </label>

            <label className="block space-y-1 text-xs text-[#A0A7B4]">
              <span>Safe margin (1920×1080 @ 96 PPI): <strong className="text-white font-mono">{wm.marginInchesRef.toFixed(2)}" ({Math.round(wm.marginInchesRef * 96)}px)</strong></span>
              <input
                type="range"
                min={0.25}
                max={3.0}
                step={0.25}
                value={wm.marginInchesRef}
                onChange={(e) => updateWm({ marginInchesRef: Number(e.target.value) })}
                className="w-full accent-[#B7F36B]"
              />
            </label>

            <label className="flex items-center justify-between text-sm text-white cursor-pointer">
              <span>Subtle drop shadow</span>
              <input
                type="checkbox"
                checked={wm.shadowEnabled}
                onChange={(e) => updateWm({ shadowEnabled: e.target.checked })}
                className="accent-[#B7F36B]"
              />
            </label>

            {/* Background removal, Contrast & Overlay blend mode */}
            <div className="pt-3 border-t border-[#1A202B] space-y-3.5">
              <p className="text-xs font-medium text-[#E4E7EC]">Background Cleanup & Overlay</p>

              <label className="flex items-center justify-between text-sm text-white cursor-pointer">
                <span>Auto-remove logo background</span>
                <input
                  type="checkbox"
                  checked={wm.removeBackground !== false}
                  disabled={processingBg}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    void runBgProcess(
                      { target: 'active', removeBackground: checked, tolerance: wm.bgTolerance ?? 30 },
                      checked ? 'Logo background removed.' : 'Showing original uncleaned logo.'
                    );
                  }}
                  className="accent-[#B7F36B]"
                />
              </label>

              {wm.removeBackground !== false && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#A0A7B4]">
                    <span>Cleanup sensitivity: <strong className="text-white font-mono">{wm.bgTolerance ?? 30}</strong></span>
                    <button
                      type="button"
                      disabled={processingBg}
                      onClick={() =>
                        void runBgProcess(
                          { target: 'active', removeBackground: true, tolerance: wm.bgTolerance ?? 30 },
                          'Re-processed logo transparency.'
                        )
                      }
                      className="text-[11px] text-[#B7F36B] hover:underline disabled:opacity-50"
                    >
                      {processingBg ? 'Cleaning...' : 'Re-apply'}
                    </button>
                  </div>
                  <input
                    type="range"
                    aria-label="Background cleanup sensitivity"
                    min={5}
                    max={80}
                    step={1}
                    value={wm.bgTolerance ?? 30}
                    onChange={(e) => updateWm({ bgTolerance: Number(e.target.value) })}
                    className="w-full accent-[#B7F36B]"
                  />
                </div>
              )}

              <label className="block space-y-1 text-xs text-[#A0A7B4]">
                <span>Contrast: <strong className="text-white font-mono">{Math.round((wm.contrast ?? 1) * 100)}%</strong></span>
                <input
                  type="range"
                  aria-label="Logo contrast"
                  min={0.5}
                  max={2.5}
                  step={0.05}
                  value={wm.contrast ?? 1}
                  onChange={(e) => updateWm({ contrast: Number(e.target.value) })}
                  className="w-full accent-[#B7F36B]"
                />
              </label>

              <label className="block space-y-1 text-xs text-[#A0A7B4]">
                <span>Brightness: <strong className="text-white font-mono">{Math.round((wm.brightness ?? 1) * 100)}%</strong></span>
                <input
                  type="range"
                  aria-label="Logo brightness"
                  min={0.5}
                  max={1.8}
                  step={0.05}
                  value={wm.brightness ?? 1}
                  onChange={(e) => updateWm({ brightness: Number(e.target.value) })}
                  className="w-full accent-[#B7F36B]"
                />
              </label>

              <div className="space-y-1.5">
                <span className="block text-xs text-[#A0A7B4]">Overlay blend mode</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {BLEND_MODE_OPTIONS.map((opt) => {
                    const active = (wm.blendMode || 'normal') === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => updateWm({ blendMode: opt.value })}
                        className={`py-1.5 rounded text-[11px] font-medium border transition-colors whitespace-nowrap ${
                          active
                            ? 'border-[#B7F36B] bg-[#B7F36B]/15 text-[#B7F36B]'
                            : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4] hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-[#1A202B] space-y-3">
              <label className="flex items-center justify-between text-sm text-white cursor-pointer">
                <span>Default for every video</span>
                <input
                  type="checkbox"
                  checked={wm.applyByDefault !== false}
                  onChange={(e) => {
                    updateWm({ applyByDefault: e.target.checked, enabled: e.target.checked ? true : wm.enabled });
                  }}
                  className="accent-[#B7F36B]"
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  updateWm({ enabled: true, applyByDefault: true });
                  onToast(
                    `Saved ${wm.widthPercent}% logo (${wm.blendMode || 'normal'}, ${Math.round((wm.contrast ?? 1) * 100)}% contrast) as default for every video.`,
                    'success'
                  );
                }}
                className="btn-accent w-full py-2.5 rounded-lg text-sm"
              >
                Set as Default for Every Video
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                             16. ABOUT FOREVER                              */
/* -------------------------------------------------------------------------- */
export function AboutView() {
  return (
    <div className="space-y-6 max-w-4xl">
      <div className="panel-hairline rounded-2xl p-8 space-y-4">
        <p className="font-display font-extrabold tracking-[0.2em] text-[#B7F36B] text-sm">FOREVER</p>
        <h2 className="text-3xl font-bold text-white">One Video. Every Language. Forever.</h2>
        <p className="text-sm text-[#A0A7B4] leading-relaxed max-w-2xl">
          FOREVER Translate Studio is a private, subscription-free multilingual video localization workbench designed for creators and filmmakers who want full control over transcripts, natural neural voices, original background audio, synchronized subtitles, and exact brand watermarking inside exported MP4 files.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="panel-hairline rounded-xl p-5 space-y-2">
          <h3 className="text-sm font-semibold text-white">Active in This Web Application</h3>
          <ul className="text-xs text-[#A0A7B4] space-y-1.5 list-disc list-inside leading-relaxed">
            <li>SQLite persistence via Node 22 native database</li>
            <li>Real FFmpeg & FFprobe inspection, mixing, ducking, subtitle burn-in, and MP4 export</li>
            <li>Top-right FOREVER watermark compositing at exact 144px reference inset on 1920×1080</li>
            <li>Server-side Gemini 3.5 Transcribe, Gemini Helium translation, and Gemini 3.8 TTS</li>
            <li>Devanagari (Nepali/Hindi), Arabic, Thai, Japanese, and Latin subtitle font rendering</li>
          </ul>
        </div>
        <div className="panel-hairline rounded-xl p-5 space-y-2">
          <h3 className="text-sm font-semibold text-white">Local Windows Companion Option</h3>
          <ul className="text-xs text-[#A0A7B4] space-y-1.5 list-disc list-inside leading-relaxed">
            <li>Includes <span className="font-mono text-white">requirements.txt</span> and <span className="font-mono text-white">run_windows.bat</span></li>
            <li>Full guides: WINDOWS_SETUP.md, INSTALLATION.md, ARCHITECTURE.md, TROUBLESHOOTING.md</li>
            <li>Optional offline Faster-Whisper, Piper TTS, Edge TTS, and Coqui adapters documented cleanly</li>
            <li>No subscriptions, ads, payment gateways, or public account sign-ups</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
