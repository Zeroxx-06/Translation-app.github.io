export type PageId =
  | 'home'
  | 'new-translation'
  | 'import'
  | 'batch'
  | 'library'
  | 'language-studio'
  | 'transcript-editor'
  | 'voice-studio'
  | 'multi-speaker'
  | 'subtitle-studio'
  | 'preview-sync'
  | 'export-settings'
  | 'export-center'
  | 'history'
  | 'settings'
  | 'logo-watermark'
  | 'about';

export type JobStatus =
  | 'waiting'
  | 'extracting_audio'
  | 'transcribing'
  | 'translating'
  | 'generating_voice'
  | 'synchronizing_audio'
  | 'rendering_video'
  | 'verifying_output'
  | 'completed'
  | 'failed'
  | 'paused'
  | 'cancelled';

export type TranslationStyle =
  | 'natural'
  | 'formal'
  | 'informal'
  | 'documentary'
  | 'conversational';

export type AudioMixMode =
  | 'replace_dialogue'
  | 'keep_music'
  | 'keep_ambient'
  | 'mix_original';

export type SubtitleExportMode = 'burned_in' | 'sidecar' | 'none';
export type SubtitleFormat = 'srt' | 'vtt' | 'ass';
export type ExportFormat = 'mp4' | 'mov' | 'mkv' | 'webm';
export type ExportResolution = 'source' | '720p' | '1080p' | '4k';
export type ExportQuality = 'high' | 'standard';

export interface TranscriptSegment {
  id: string;
  startSec: number;
  endSec: number;
  speaker: string;
  sourceText: string;
  translatedText: string;
  voiceId?: string;
  audioPath?: string;
  audioDurationSec?: number;
  appliedTempo?: number;
}

export interface SpeakerProfile {
  id: string;
  label: string;
  gender: 'male' | 'female' | 'neutral';
  voiceId: string;
  style: string;
}

export interface SubtitleStyle {
  fontFamily: string;
  fontSize: number;
  textColor: string;
  outlineColor: string;
  outlineWidth: number;
  shadow: number;
  backgroundOpacity: number;
  position: 'bottom' | 'center' | 'top';
  alignment: 'center' | 'left' | 'right';
}

export interface AudioMixSettings {
  mode: AudioMixMode;
  originalVolume: number; // 0 to 1.5
  translatedVolume: number; // 0 to 1.5
  musicVolume: number; // 0 to 1.5
  ambientVolume: number; // 0 to 1.5
  duckingEnabled: boolean;
}

export type WatermarkBlendMode =
  | 'normal'
  | 'overlay'
  | 'screen'
  | 'softlight'
  | 'multiply'
  | 'lighten';

export type WatermarkPositionPreset =
  | 'top-right'
  | 'top-left'
  | 'bottom-right'
  | 'bottom-left'
  | 'center'
  | 'custom';

export interface WatermarkSettings {
  enabled: boolean;
  logoMode: 'wordmark' | 'uploaded' | 'studio_preset';
  logoFilename: string | null;
  logoUrl: string | null;
  processedLogoFilename?: string | null;
  processedLogoUrl?: string | null;
  logoWidth: number;
  logoHeight: number;
  widthPercent: number; // default 6 (or 2..35 adjustable)
  opacity: number; // 0 to 1, default 0.9
  marginInchesRef: number; // default 1.5 inches on 1920x1080 @ 96 PPI = 144px
  positionPreset?: WatermarkPositionPreset;
  customXPercent?: number; // 0..100 when positionPreset === 'custom'
  customYPercent?: number; // 0..100 when positionPreset === 'custom'
  marginTopInches?: number;
  marginRightInches?: number;
  marginBottomInches?: number;
  marginLeftInches?: number;
  lockAspectRatio?: boolean;
  heightPercentOverride?: number | null;
  autoScale?: boolean;
  minDimensionPx?: number;
  maxDimensionPx?: number;
  shadowEnabled: boolean;
  shadowOpacity?: number; // 0..1
  outlineEnabled?: boolean;
  outlineWidthPx?: number;
  outlineColor?: string;
  bgBoxEnabled?: boolean;
  bgBoxColor?: string;
  bgBoxOpacity?: number;
  bgBoxPaddingPx?: number;
  bgBoxRadiusPx?: number;
  timingMode?: 'entire_video' | 'range';
  startSec?: number;
  endSec?: number;
  applyAllLanguages?: boolean;
  applyByDefault?: boolean; // apply to all videos in batch & new translations
  removeBackground?: boolean; // auto-strip solid/checkerboard background into transparent PNG
  bgTolerance?: number; // 5..80 sensitivity for background removal
  contrast?: number; // 0.5..2.5 (1.0 = normal)
  brightness?: number; // 0.5..1.8 (1.0 = normal)
  blendMode?: WatermarkBlendMode; // overlay compositing mode
}

export interface StoredLogoEntry {
  filename: string;
  url: string;
  cleanedUrl: string | null;
  isClean: boolean;
  sizeBytes: number;
  width: number;
  height: number;
  createdAt: string;
}

export interface WatermarkPreset {
  id: string;
  name: string;
  builtIn?: boolean;
  settings: Partial<WatermarkSettings>;
}

export interface ExportPreset {
  id: string;
  name: string;
  format: ExportFormat;
  resolution: ExportResolution;
  quality: ExportQuality;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  preserveFrameRate: boolean;
  targetFps: number;
  subtitleMode: SubtitleExportMode;
  watermarkEnabled: boolean;
}

export interface StudioProject {
  id: string;
  name: string;
  sourceFilename: string;
  sourcePath: string;
  sourceMediaUrl: string;
  thumbnailUrl: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  fileSizeBytes: number;
  hasAudio: boolean;
  videoCodec: string;
  audioCodec: string;
  sourceLanguage: string;
  targetLanguages: string[];
  activeTargetLanguage: string;
  translationStyle: TranslationStyle;
  glossary: string;
  status: JobStatus;
  segments: TranscriptSegment[];
  translationsByLang: Record<string, Record<string, string>>;
  speakers: SpeakerProfile[];
  subtitleStyle: SubtitleStyle;
  subtitleMode: SubtitleExportMode;
  audioMix: AudioMixSettings;
  createdAt: string;
  updatedAt: string;
  isSample?: boolean;
}

export interface ProcessingJob {
  id: string;
  projectId: string;
  projectName: string;
  targetLanguage: string;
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
  status: JobStatus;
  stageLabel: string;
  progress: number; // Real stage progress 0..100
  errorMessage: string | null;
  providerTrace?: string | null;
  outputId: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface ExportedOutput {
  id: string;
  projectId: string;
  projectName: string;
  jobId: string;
  language: string;
  filename: string;
  filePath: string;
  downloadUrl: string;
  srtPath: string | null;
  vttPath: string | null;
  assPath: string | null;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  fileSizeBytes: number;
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec: string;
  audioCodec: string;
  watermarkApplied: boolean;
  subtitleMode: SubtitleExportMode;
  verifiedByFfprobe: boolean;
  providerSummary?: string | null;
  createdAt: string;
}

/* --------------------- AI OPERATING MODES & PROVIDER MANAGER --------------------- */

export type AiOperatingMode = 'auto' | 'manual' | 'local' | 'cloud' | 'hybrid';

export type AiTaskType =
  | 'transcription'
  | 'language_detection'
  | 'translation'
  | 'context_correction'
  | 'tts'
  | 'speaker_recognition'
  | 'subtitle_translation'
  | 'audio_enhancement'
  | 'quality_check';

export type AiProviderCategory =
  | 'text_translation'
  | 'speech_recognition'
  | 'tts'
  | 'speaker_detection'
  | 'audio_enhancement'
  | 'multimodal';

export type AiProviderApiFormat =
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'elevenlabs'
  | 'google_tts'
  | 'azure_speech'
  | 'local_cli'
  | 'local_ffmpeg'
  | 'custom_openai';

export interface AiProviderConfig {
  id: string;
  name: string;
  category: AiProviderCategory;
  apiFormat: AiProviderApiFormat;
  isLocal: boolean;
  builtIn: boolean;
  enabled: boolean;
  baseUrl: string;
  defaultModel: string;
  availableModels: string[];
  capabilities: AiTaskType[];
  organizationId?: string;
  customHeadersJson?: string;
  description: string;
  requiresApiKey: boolean;
  hasApiKey: boolean;
  keySource: 'env' | 'vault' | 'none';
  maskedKey: string | null;
  envVarName?: string;
  status: 'ready' | 'unconfigured' | 'unavailable' | 'error';
  lastTestedAt: string | null;
  lastError: string | null;
  lastLatencyMs: number | null;
  usageNote?: string | null;
}

export interface AiTaskSelection {
  providerId: string;
  model: string;
  fallbackProviderId: string | null;
  fallbackModel: string | null;
}

export interface AiConfigProfile {
  id: string;
  name: string;
  description: string;
  builtIn?: boolean;
  mode: AiOperatingMode;
  tasks: Record<AiTaskType, AiTaskSelection>;
}

export interface AiRoutingSettings {
  mode: AiOperatingMode;
  activeProfileId: string;
  fallbackEnabled: boolean;
  tasks: Record<AiTaskType, AiTaskSelection>;
}

export interface StudioSettings {
  translationProvider: 'gemini' | 'local_offline';
  voiceProvider: 'gemini_tts' | 'local_companion';
  defaultSourceLanguage: string;
  defaultTargetLanguages: string[];
  defaultTranslationStyle: TranslationStyle;
  defaultVoiceId: string;
  defaultSpeechSpeed: number;
  defaultPitch: number;
  defaultVolume: number;
  defaultPauseMs: number;
  defaultVideoFormat: ExportFormat;
  defaultOutputResolution: ExportResolution;
  defaultQuality: ExportQuality;
  defaultVideoBitrateKbps: number;
  defaultAudioBitrateKbps: number;
  preserveFrameRate: boolean;
  defaultTargetFps: number;
  defaultSubtitleMode: SubtitleExportMode;
  outputFolderLabel: string;
  localProcessingOnly: boolean;
  showCloudWarning: boolean;
  watermark: WatermarkSettings;
  watermarkPresets?: WatermarkPreset[];
  exportPresets?: ExportPreset[];
  terminologyNotes: string;
}

export interface SystemCapabilities {
  ffmpegAvailable: boolean;
  ffmpegVersion: string;
  ffprobeAvailable: boolean;
  geminiConfigured: boolean;
  pythonAvailable: boolean;
  pythonVersion: string;
  fasterWhisperInstalled: boolean;
  edgeTtsInstalled: boolean;
  diskTotalBytes: number;
  diskFreeBytes: number;
  dataDir: string;
  exportsDir: string;
  uploadsDir: string;
  activeLogoExists: boolean;
  chunkSizeBytes?: number;
  maxUploadBytes?: number;
}

export interface SystemDiagnostics {
  ok: boolean;
  readyToProcess: boolean;
  timestamp: string;
  backendReachable: boolean;
  apiHealthy: boolean;
  uploadEndpointHealthy: boolean;
  sqliteWritable: boolean;
  uploadsDirWritable: boolean;
  exportsDirWritable: boolean;
  ffmpegAvailable: boolean;
  ffmpegVersion: string;
  ffprobeAvailable: boolean;
  ffprobeVersion: string;
  diskFreeBytes: number;
  diskTotalBytes: number;
  chunkSizeBytes: number;
  maxUploadBytes: number;
  aiConfiguredCount: number;
  aiActiveMode: AiOperatingMode;
  warnings: string[];
}

export interface LanguageOption {
  code: string;
  name: string;
  nativeName: string;
  bcp47: string;
  translationAvailable: boolean;
  ttsAvailable: boolean;
  fontHint: string;
}

export interface VoiceOption {
  id: string;
  name: string;
  geminiVoice: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
  gender: 'male' | 'female';
  style: string;
  narrationType: 'Natural' | 'Documentary' | 'Conversational' | 'Professional' | 'Emotional' | 'Calm';
  accent: string;
  locality: 'Online Neural' | 'Local Companion';
  supportedLanguages: string;
  description: string;
}

export interface DashboardStats {
  totalVideosProcessed: number;
  totalTranslatedMinutes: number;
  totalProjects: number;
  activeJobs: number;
  failedJobs: number;
  totalExports: number;
  diskFreeBytes: number;
  diskTotalBytes: number;
}

export interface WatermarkGeometry {
  frameWidth: number;
  frameHeight: number;
  scaleFactor: number;
  logoWidthPx: number;
  logoHeightPx: number;
  insetTopPx: number;
  insetRightPx: number;
  insetBottomPx: number;
  insetLeftPx: number;
  xPx: number;
  yPx: number;
  widthPercentClamped: number;
  referenceInsetPx: number;
}

export interface SyncSegmentResult {
  id: string;
  startSec: number;
  endSec: number;
  targetDurationSec: number;
  audioDurationSec: number;
  tempo: number;
  effectiveDurationSec: number;
  overflowSec: number;
  needsSubtitleAdjust: boolean;
}

export interface UploadDiagnosticError {
  title: string;
  httpStatus?: number;
  code: string;
  message: string;
  details: string;
  suggestedSolution: string;
}

