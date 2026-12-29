import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  db,
  deleteProviderSecret,
  getProviderSecret,
  getProviderSecretMeta,
  logHistoryEvent,
  maskSecretKey,
  saveProviderSecret,
} from './db.ts';
import { checkBinaryVersion, runProcess } from './ffmpeg.ts';
import {
  generateSpeechWav as geminiGenerateSpeechWav,
  isGeminiConfigured,
  transcribeAudioFile as geminiTranscribeAudioFile,
  translateSegments as geminiTranslateSegments,
} from './gemini.ts';
import { getLanguageByCode, getVoiceById } from '../src/data/catalog.ts';
import type {
  AiConfigProfile,
  AiOperatingMode,
  AiProviderApiFormat,
  AiProviderCategory,
  AiProviderConfig,
  AiRoutingSettings,
  AiTaskSelection,
  AiTaskType,
  TranscriptSegment,
  TranslationStyle,
} from '../src/types/studio.ts';

export const AI_TASK_LIST: Array<{
  task: AiTaskType;
  label: string;
  description: string;
}> = [
  { task: 'transcription', label: 'Speech Recognition / Transcription', description: 'Convert spoken video audio into timed source text.' },
  { task: 'language_detection', label: 'Language Detection', description: 'Identify the primary spoken language automatically.' },
  { task: 'translation', label: 'Text Translation', description: 'Translate timed segments into target languages with glossary preservation.' },
  { task: 'context_correction', label: 'Context & Terminology Correction', description: 'Refine names, idioms, and phrasing to fit spoken timing.' },
  { task: 'tts', label: 'Voice Generation (TTS)', description: 'Synthesize natural-sounding translated speech tracks.' },
  { task: 'speaker_recognition', label: 'Speaker Detection / Diarization', description: 'Separate speakers for multi-voice assignments.' },
  { task: 'subtitle_translation', label: 'Subtitle Translation', description: 'Keep subtitle cues concise, readable, and synchronized.' },
  { task: 'audio_enhancement', label: 'Audio Cleanup / Enhancement', description: 'Reduce background noise and normalize voice levels locally.' },
  { task: 'quality_check', label: 'Output Quality Review', description: 'Verify translated timing, completeness, and dubbing coherence.' },
];

interface StoredProviderRecord {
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
  envVarName?: string;
  binaryCmd?: string;
  binaryArgs?: string[];
  lastTestedAt: string | null;
  lastError: string | null;
  lastLatencyMs: number | null;
  usageNote?: string | null;
}

const BUILT_IN_PROVIDER_RECORDS: StoredProviderRecord[] = [
  {
    id: 'google-gemini',
    name: 'Google Gemini',
    category: 'multimodal',
    apiFormat: 'gemini',
    isLocal: false,
    builtIn: true,
    enabled: true,
    baseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-helium',
    availableModels: ['gemini-helium', 'gemini-3.5-transcribe', 'gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'],
    capabilities: [
      'transcription',
      'language_detection',
      'translation',
      'context_correction',
      'tts',
      'speaker_recognition',
      'subtitle_translation',
      'quality_check',
    ],
    description: 'Primary multimodal AI engine for transcription, translation, and 33-language neural voice dubbing.',
    requiresApiKey: true,
    envVarName: 'GEMINI_API_KEY',
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    category: 'text_translation',
    apiFormat: 'openai',
    isLocal: false,
    builtIn: true,
    enabled: true,
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    availableModels: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4o-mini-tts', 'whisper-1'],
    capabilities: ['transcription', 'language_detection', 'translation', 'context_correction', 'tts', 'subtitle_translation', 'quality_check'],
    description: 'OpenAI GPT models for translation/context, Whisper API transcription, and OpenAI TTS.',
    requiresApiKey: true,
    envVarName: 'OPENAI_API_KEY',
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'anthropic-claude',
    name: 'Anthropic Claude',
    category: 'text_translation',
    apiFormat: 'anthropic',
    isLocal: false,
    builtIn: true,
    enabled: true,
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    availableModels: ['claude-sonnet-4-20250514', 'claude-3-5-haiku-20241022'],
    capabilities: ['language_detection', 'translation', 'context_correction', 'subtitle_translation', 'quality_check'],
    description: 'Nuanced multilingual dialogue translation, cultural adaptation, and subtitle refinement.',
    requiresApiKey: true,
    envVarName: 'ANTHROPIC_API_KEY',
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    category: 'text_translation',
    apiFormat: 'openai',
    isLocal: false,
    builtIn: true,
    enabled: true,
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    availableModels: ['deepseek-chat', 'deepseek-reasoner'],
    capabilities: ['language_detection', 'translation', 'context_correction', 'subtitle_translation', 'quality_check'],
    description: 'High-efficiency Asian & global language translation via OpenAI-compatible API.',
    requiresApiKey: true,
    envVarName: 'DEEPSEEK_API_KEY',
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'groq',
    name: 'Groq',
    category: 'text_translation',
    apiFormat: 'openai',
    isLocal: false,
    builtIn: true,
    enabled: true,
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    availableModels: ['llama-3.3-70b-versatile', 'whisper-large-v3-turbo'],
    capabilities: ['transcription', 'language_detection', 'translation', 'context_correction', 'subtitle_translation', 'quality_check'],
    description: 'Ultra-low-latency Whisper transcription and LPU-accelerated translation.',
    requiresApiKey: true,
    envVarName: 'GROQ_API_KEY',
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'mistral',
    name: 'Mistral',
    category: 'text_translation',
    apiFormat: 'openai',
    isLocal: false,
    builtIn: true,
    enabled: true,
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-large-latest',
    availableModels: ['mistral-large-latest', 'mistral-small-latest'],
    capabilities: ['language_detection', 'translation', 'context_correction', 'subtitle_translation', 'quality_check'],
    description: 'European & multilingual translation models.',
    requiresApiKey: true,
    envVarName: 'MISTRAL_API_KEY',
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'qwen',
    name: 'Qwen (Alibaba Cloud)',
    category: 'text_translation',
    apiFormat: 'openai',
    isLocal: false,
    builtIn: true,
    enabled: true,
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    availableModels: ['qwen-plus', 'qwen-turbo', 'qwen-max'],
    capabilities: ['language_detection', 'translation', 'context_correction', 'subtitle_translation', 'quality_check'],
    description: 'Multilingual LLM family with strong CJK, South Asian, and European coverage.',
    requiresApiKey: true,
    envVarName: 'QWEN_API_KEY',
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    category: 'text_translation',
    apiFormat: 'openai',
    isLocal: false,
    builtIn: true,
    enabled: true,
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    availableModels: ['google/gemini-2.5-flash', 'openai/gpt-4o-mini', 'anthropic/claude-3.5-sonnet'],
    capabilities: ['language_detection', 'translation', 'context_correction', 'subtitle_translation', 'quality_check'],
    description: 'Unified routing gateway across hundreds of cloud LLMs.',
    requiresApiKey: true,
    envVarName: 'OPENROUTER_API_KEY',
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'together-ai',
    name: 'Together AI',
    category: 'text_translation',
    apiFormat: 'openai',
    isLocal: false,
    builtIn: true,
    enabled: true,
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    availableModels: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'Qwen/Qwen2.5-72B-Instruct-Turbo'],
    capabilities: ['language_detection', 'translation', 'context_correction', 'subtitle_translation', 'quality_check'],
    description: 'Fast open-weights inference for translation and subtitle editing.',
    requiresApiKey: true,
    envVarName: 'TOGETHER_API_KEY',
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    category: 'tts',
    apiFormat: 'elevenlabs',
    isLocal: false,
    builtIn: true,
    enabled: true,
    baseUrl: 'https://api.elevenlabs.io/v1',
    defaultModel: 'eleven_multilingual_v2',
    availableModels: ['eleven_multilingual_v2', 'eleven_flash_v2_5', 'eleven_turbo_v2_5'],
    capabilities: ['tts'],
    description: 'Expressive multilingual voice cloning and studio neural dubbing.',
    requiresApiKey: true,
    envVarName: 'ELEVENLABS_API_KEY',
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'google-cloud-tts',
    name: 'Google Cloud TTS',
    category: 'tts',
    apiFormat: 'google_tts',
    isLocal: false,
    builtIn: true,
    enabled: true,
    baseUrl: 'https://texttospeech.googleapis.com/v1',
    defaultModel: 'Chirp3-HD',
    availableModels: ['Chirp3-HD', 'Neural2', 'Wavenet', 'Standard'],
    capabilities: ['tts'],
    description: 'Google Cloud Text-to-Speech API supporting 50+ languages including Nepali and Hindi.',
    requiresApiKey: true,
    envVarName: 'GOOGLE_CLOUD_TTS_KEY',
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'azure-speech',
    name: 'Azure Speech',
    category: 'tts',
    apiFormat: 'azure_speech',
    isLocal: false,
    builtIn: true,
    enabled: true,
    baseUrl: 'https://eastus.tts.speech.microsoft.com',
    defaultModel: 'Neural',
    availableModels: ['Neural', 'MultilingualNeural'],
    capabilities: ['tts'],
    description: 'Microsoft Azure Cognitive Services neural voices (set region URL or AZURE_SPEECH_REGION).',
    requiresApiKey: true,
    envVarName: 'AZURE_SPEECH_KEY',
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'faster-whisper',
    name: 'Faster-Whisper (Local)',
    category: 'speech_recognition',
    apiFormat: 'local_cli',
    isLocal: true,
    builtIn: true,
    enabled: true,
    baseUrl: 'local://faster-whisper',
    defaultModel: 'medium',
    availableModels: ['tiny', 'base', 'small', 'medium', 'large-v3'],
    capabilities: ['transcription', 'language_detection'],
    description: 'Offline CTranslate2 Whisper engine for private Windows/Linux speech recognition.',
    requiresApiKey: false,
    binaryCmd: 'python3',
    binaryArgs: ['-c', 'import faster_whisper; print(faster_whisper.__version__)'],
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'openai-whisper',
    name: 'Whisper CLI (Local)',
    category: 'speech_recognition',
    apiFormat: 'local_cli',
    isLocal: true,
    builtIn: true,
    enabled: true,
    baseUrl: 'local://whisper',
    defaultModel: 'medium',
    availableModels: ['tiny', 'base', 'small', 'medium', 'large'],
    capabilities: ['transcription', 'language_detection'],
    description: 'Local OpenAI Whisper CLI transcription engine.',
    requiresApiKey: false,
    binaryCmd: 'whisper',
    binaryArgs: ['--help'],
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'edge-neural-tts',
    name: 'Edge Neural TTS',
    category: 'tts',
    apiFormat: 'local_cli',
    isLocal: true,
    builtIn: true,
    enabled: true,
    baseUrl: 'local://edge-tts',
    defaultModel: 'ne-NP-SagarNeural',
    availableModels: ['ne-NP-SagarNeural', 'ne-NP-HemkalaNeural', 'hi-IN-MadhurNeural', 'ja-JP-NanamiNeural', 'en-US-AriaNeural'],
    capabilities: ['tts'],
    description: 'Python edge-tts companion CLI (works on Windows companion setup).',
    requiresApiKey: false,
    binaryCmd: 'edge-tts',
    binaryArgs: ['--version'],
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'piper-tts',
    name: 'Piper TTS (Offline)',
    category: 'tts',
    apiFormat: 'local_cli',
    isLocal: true,
    builtIn: true,
    enabled: true,
    baseUrl: 'local://piper',
    defaultModel: 'ne_NP-google-medium',
    availableModels: ['ne_NP-google-medium', 'en_US-lessac-medium', 'hi_IN-rohan-medium'],
    capabilities: ['tts'],
    description: 'Ultra-fast local neural TTS via Piper binary + ONNX voice packs.',
    requiresApiKey: false,
    binaryCmd: 'piper',
    binaryArgs: ['--help'],
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'coqui-tts',
    name: 'Coqui TTS (Offline)',
    category: 'tts',
    apiFormat: 'local_cli',
    isLocal: true,
    builtIn: true,
    enabled: true,
    baseUrl: 'local://coqui-tts',
    defaultModel: 'tts_models/multilingual/multi-dataset/xtts_v2',
    availableModels: ['tts_models/multilingual/multi-dataset/xtts_v2'],
    capabilities: ['tts'],
    description: 'Local XTTS v2 voice synthesis & cloning CLI.',
    requiresApiKey: false,
    binaryCmd: 'tts',
    binaryArgs: ['--help'],
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'local-diarization',
    name: 'Local Speaker Diarization',
    category: 'speaker_detection',
    apiFormat: 'local_cli',
    isLocal: true,
    builtIn: true,
    enabled: true,
    baseUrl: 'local://diarization',
    defaultModel: 'pyannote-3.1',
    availableModels: ['pyannote-3.1', 'pause-heuristic'],
    capabilities: ['speaker_recognition'],
    description: 'Offline speaker segmentation via pyannote.audio or pause/energy boundaries.',
    requiresApiKey: false,
    binaryCmd: 'python3',
    binaryArgs: ['-c', 'import pyannote.audio'],
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
  {
    id: 'ffmpeg-audio-enhance',
    name: 'FFmpeg Audio Enhancement (Local)',
    category: 'audio_enhancement',
    apiFormat: 'local_ffmpeg',
    isLocal: true,
    builtIn: true,
    enabled: true,
    baseUrl: 'local://ffmpeg',
    defaultModel: 'loudnorm-afftdn',
    availableModels: ['loudnorm-afftdn', 'loudnorm-only'],
    capabilities: ['audio_enhancement'],
    description: 'Built-in local FFmpeg speech denoising, sidechain ducking, and EBU R128 loudness normalization.',
    requiresApiKey: false,
    binaryCmd: 'ffmpeg',
    binaryArgs: ['-version'],
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  },
];

function defaultTaskSelections(): Record<AiTaskType, AiTaskSelection> {
  return {
    transcription: { providerId: 'google-gemini', model: 'gemini-3.5-transcribe', fallbackProviderId: 'openai', fallbackModel: 'whisper-1' },
    language_detection: { providerId: 'google-gemini', model: 'gemini-helium', fallbackProviderId: 'openai', fallbackModel: 'gpt-4o-mini' },
    translation: { providerId: 'google-gemini', model: 'gemini-helium', fallbackProviderId: 'openai', fallbackModel: 'gpt-4o-mini' },
    context_correction: { providerId: 'google-gemini', model: 'gemini-helium', fallbackProviderId: 'anthropic-claude', fallbackModel: 'claude-sonnet-4-20250514' },
    tts: { providerId: 'google-gemini', model: 'gemini-3.8-flash-lite-tts', fallbackProviderId: 'elevenlabs', fallbackModel: 'eleven_multilingual_v2' },
    speaker_recognition: { providerId: 'google-gemini', model: 'gemini-helium', fallbackProviderId: 'local-diarization', fallbackModel: 'pause-heuristic' },
    subtitle_translation: { providerId: 'google-gemini', model: 'gemini-helium', fallbackProviderId: 'openai', fallbackModel: 'gpt-4o-mini' },
    audio_enhancement: { providerId: 'ffmpeg-audio-enhance', model: 'loudnorm-afftdn', fallbackProviderId: null, fallbackModel: null },
    quality_check: { providerId: 'google-gemini', model: 'gemini-helium', fallbackProviderId: 'openai', fallbackModel: 'gpt-4o-mini' },
  };
}

export const DEFAULT_AI_ROUTING: AiRoutingSettings = {
  mode: 'auto',
  activeProfileId: 'best-quality',
  fallbackEnabled: true,
  tasks: defaultTaskSelections(),
};

export const BUILT_IN_AI_PROFILES: AiConfigProfile[] = [
  {
    id: 'best-quality',
    name: 'Best Quality',
    description: 'Studio-grade Gemini neural voices, contextual translation, and local FFmpeg mastering.',
    builtIn: true,
    mode: 'auto',
    tasks: defaultTaskSelections(),
  },
  {
    id: 'local-only',
    name: 'Local Only',
    description: 'Strictly offline local engines (Faster-Whisper, Piper TTS, FFmpeg audio). Refuses external cloud APIs.',
    builtIn: true,
    mode: 'local',
    tasks: {
      transcription: { providerId: 'faster-whisper', model: 'medium', fallbackProviderId: 'openai-whisper', fallbackModel: 'medium' },
      language_detection: { providerId: 'faster-whisper', model: 'medium', fallbackProviderId: null, fallbackModel: null },
      translation: { providerId: 'google-gemini', model: 'gemini-helium', fallbackProviderId: null, fallbackModel: null },
      context_correction: { providerId: 'google-gemini', model: 'gemini-helium', fallbackProviderId: null, fallbackModel: null },
      tts: { providerId: 'piper-tts', model: 'ne_NP-google-medium', fallbackProviderId: 'coqui-tts', fallbackModel: 'tts_models/multilingual/multi-dataset/xtts_v2' },
      speaker_recognition: { providerId: 'local-diarization', model: 'pyannote-3.1', fallbackProviderId: null, fallbackModel: null },
      subtitle_translation: { providerId: 'google-gemini', model: 'gemini-helium', fallbackProviderId: null, fallbackModel: null },
      audio_enhancement: { providerId: 'ffmpeg-audio-enhance', model: 'loudnorm-afftdn', fallbackProviderId: null, fallbackModel: null },
      quality_check: { providerId: 'google-gemini', model: 'gemini-helium', fallbackProviderId: null, fallbackModel: null },
    },
  },
  {
    id: 'fast-processing',
    name: 'Fast Processing',
    description: 'Low-latency Groq / Gemini Flash Lite routing for rapid previews and high-volume dubbing.',
    builtIn: true,
    mode: 'hybrid',
    tasks: {
      ...defaultTaskSelections(),
      transcription: { providerId: 'groq', model: 'whisper-large-v3-turbo', fallbackProviderId: 'google-gemini', fallbackModel: 'gemini-3.5-transcribe' },
      translation: { providerId: 'groq', model: 'llama-3.3-70b-versatile', fallbackProviderId: 'google-gemini', fallbackModel: 'gemini-helium' },
    },
  },
  {
    id: 'custom-profile',
    name: 'Custom',
    description: 'User-tuned provider routing and fallback matrix.',
    builtIn: true,
    mode: 'manual',
    tasks: defaultTaskSelections(),
  },
];

export function validateProviderBaseUrl(rawUrl: string, isLocal: boolean): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Base URL is required.');
  }
  if (trimmed.startsWith('local://')) {
    return trimmed;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL format. Enter a valid http:// or https:// endpoint URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// endpoints are allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  // Always block cloud metadata IP ranges against SSRF
  if (host === '169.254.169.254' || host.startsWith('169.254.') || host === 'metadata.google.internal') {
    throw new Error('Cloud metadata endpoints are blocked for security.');
  }
  if (!isLocal && (host === 'localhost' || host === '127.0.0.1' || host === '::1')) {
    throw new Error('Localhost URLs require marking the provider as Local / Self-Hosted.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function seedAiStore(): void {
  const count = (db.prepare('SELECT COUNT(*) as c FROM ai_providers').get() as { c: number }).c;
  const now = new Date().toISOString();
  if (count === 0) {
    const insert = db.prepare('INSERT INTO ai_providers (id, data_json, created_at, updated_at) VALUES (?, ?, ?, ?)');
    for (const rec of BUILT_IN_PROVIDER_RECORDS) {
      insert.run(rec.id, JSON.stringify(rec), now, now);
    }
  } else {
    // Ensure any newly added built-in providers exist without overwriting user edits
    const existing = new Set(
      (db.prepare('SELECT id FROM ai_providers').all() as Array<{ id: string }>).map((r) => r.id)
    );
    const insert = db.prepare('INSERT INTO ai_providers (id, data_json, created_at, updated_at) VALUES (?, ?, ?, ?)');
    for (const rec of BUILT_IN_PROVIDER_RECORDS) {
      if (!existing.has(rec.id)) {
        insert.run(rec.id, JSON.stringify(rec), now, now);
      }
    }
  }

  const profileCount = (db.prepare('SELECT COUNT(*) as c FROM ai_profiles').get() as { c: number }).c;
  if (profileCount === 0) {
    const insertProf = db.prepare('INSERT INTO ai_profiles (id, data_json, updated_at) VALUES (?, ?, ?)');
    for (const prof of BUILT_IN_AI_PROFILES) {
      insertProf.run(prof.id, JSON.stringify(prof), now);
    }
  }
}

function getRawProviderRecords(): StoredProviderRecord[] {
  seedAiStore();
  const rows = db.prepare('SELECT data_json FROM ai_providers ORDER BY created_at ASC').all() as Array<{ data_json: string }>;
  return rows.map((r) => JSON.parse(r.data_json) as StoredProviderRecord);
}

function resolveProviderApiKey(rec: StoredProviderRecord): {
  key: string | null;
  source: 'env' | 'vault' | 'none';
  maskedKey: string | null;
} {
  const vaultSecret = getProviderSecret(rec.id);
  const vaultMeta = getProviderSecretMeta(rec.id);
  if (vaultSecret && vaultSecret.trim()) {
    return { key: vaultSecret.trim(), source: 'vault', maskedKey: vaultMeta.maskedKey || maskSecretKey(vaultSecret) };
  }
  if (rec.envVarName) {
    const envVal = process.env[rec.envVarName];
    if (envVal && envVal.trim() && envVal !== 'MY_GEMINI_API_KEY') {
      return { key: envVal.trim(), source: 'env', maskedKey: maskSecretKey(envVal) };
    }
  }
  return { key: null, source: 'none', maskedKey: null };
}

function toPublicProvider(rec: StoredProviderRecord): AiProviderConfig {
  const keyInfo = resolveProviderApiKey(rec);
  const hasKey = !rec.requiresApiKey || Boolean(keyInfo.key);
  let status: AiProviderConfig['status'] = 'ready';
  if (!rec.enabled) {
    status = 'unavailable';
  } else if (rec.requiresApiKey && !keyInfo.key) {
    status = 'unconfigured';
  } else if (rec.lastError) {
    status = 'error';
  }

  return {
    id: rec.id,
    name: rec.name,
    category: rec.category,
    apiFormat: rec.apiFormat,
    isLocal: rec.isLocal,
    builtIn: rec.builtIn,
    enabled: rec.enabled,
    baseUrl: rec.baseUrl,
    defaultModel: rec.defaultModel,
    availableModels: rec.availableModels,
    capabilities: rec.capabilities,
    organizationId: rec.organizationId,
    customHeadersJson: rec.customHeadersJson,
    description: rec.description,
    requiresApiKey: rec.requiresApiKey,
    hasApiKey: hasKey && Boolean(keyInfo.key),
    keySource: keyInfo.source,
    maskedKey: keyInfo.maskedKey,
    envVarName: rec.envVarName,
    status,
    lastTestedAt: rec.lastTestedAt,
    lastError: rec.lastError,
    lastLatencyMs: rec.lastLatencyMs,
    usageNote: rec.usageNote || null,
  };
}

export function listAiProviders(): AiProviderConfig[] {
  return getRawProviderRecords().map(toPublicProvider);
}

export function getAiProvider(id: string): AiProviderConfig | null {
  const rec = getRawProviderRecords().find((r) => r.id === id);
  return rec ? toPublicProvider(rec) : null;
}

function saveRawProviderRecord(rec: StoredProviderRecord): StoredProviderRecord {
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO ai_providers (id, data_json, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at'
  ).run(rec.id, JSON.stringify(rec), now, now);
  return rec;
}

export function createCustomAiProvider(input: {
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
}): AiProviderConfig {
  const name = (input.name || '').trim();
  if (!name) throw new Error('Provider name is required.');
  if (!Array.isArray(input.capabilities) || input.capabilities.length === 0) {
    throw new Error('Select at least one AI capability for this provider.');
  }
  const baseUrl = validateProviderBaseUrl(input.baseUrl, input.isLocal);
  const defaultModel = (input.defaultModel || '').trim();
  if (!defaultModel) throw new Error('Default model name is required.');

  if (input.customHeadersJson?.trim()) {
    try {
      const parsed = JSON.parse(input.customHeadersJson);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('Custom headers must be a JSON object.');
      }
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : 'Custom headers must be valid JSON.');
    }
  }

  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'custom';
  const id = `custom-${slug}-${crypto.randomUUID().slice(0, 6)}`;
  const models = Array.from(
    new Set([defaultModel, ...(input.availableModels || []).map((m) => m.trim()).filter(Boolean)])
  );

  const rec: StoredProviderRecord = {
    id,
    name,
    category: input.category,
    apiFormat: input.apiFormat,
    isLocal: Boolean(input.isLocal),
    builtIn: false,
    enabled: true,
    baseUrl,
    defaultModel,
    availableModels: models,
    capabilities: input.capabilities,
    organizationId: input.organizationId?.trim() || undefined,
    customHeadersJson: input.customHeadersJson?.trim() || undefined,
    description: input.description?.trim() || `Custom ${input.apiFormat} provider (${baseUrl})`,
    requiresApiKey: input.requiresApiKey ?? !input.isLocal,
    lastTestedAt: null,
    lastError: null,
    lastLatencyMs: null,
  };

  saveRawProviderRecord(rec);
  if (input.apiKey && input.apiKey.trim()) {
    saveProviderSecret(id, input.apiKey.trim());
  }
  logHistoryEvent('ai_provider_added', `Added custom AI provider: ${name}.`, 'info');
  return toPublicProvider(rec);
}

export function updateAiProvider(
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
): AiProviderConfig {
  const rec = getRawProviderRecords().find((r) => r.id === id);
  if (!rec) throw new Error('AI provider not found.');

  const nextIsLocal = typeof patch.isLocal === 'boolean' ? patch.isLocal : rec.isLocal;
  const nextBaseUrl =
    typeof patch.baseUrl === 'string' ? validateProviderBaseUrl(patch.baseUrl, nextIsLocal) : rec.baseUrl;

  if (typeof patch.customHeadersJson === 'string' && patch.customHeadersJson.trim()) {
    const parsed = JSON.parse(patch.customHeadersJson);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('Custom headers must be a JSON object.');
    }
  }

  const nextModels = Array.isArray(patch.availableModels)
    ? Array.from(new Set(patch.availableModels.map((m) => m.trim()).filter(Boolean)))
    : rec.availableModels;

  const nextDefaultModel = typeof patch.defaultModel === 'string' && patch.defaultModel.trim()
    ? patch.defaultModel.trim()
    : rec.defaultModel;
  if (!nextModels.includes(nextDefaultModel)) {
    nextModels.unshift(nextDefaultModel);
  }

  const updated: StoredProviderRecord = {
    ...rec,
    name: !rec.builtIn && typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim() : rec.name,
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : rec.enabled,
    isLocal: nextIsLocal,
    baseUrl: nextBaseUrl,
    defaultModel: nextDefaultModel,
    availableModels: nextModels,
    capabilities: !rec.builtIn && Array.isArray(patch.capabilities) && patch.capabilities.length > 0 ? patch.capabilities : rec.capabilities,
    organizationId: typeof patch.organizationId === 'string' ? patch.organizationId.trim() || undefined : rec.organizationId,
    customHeadersJson: typeof patch.customHeadersJson === 'string' ? patch.customHeadersJson.trim() || undefined : rec.customHeadersJson,
    description: typeof patch.description === 'string' ? patch.description.trim() : rec.description,
    requiresApiKey: typeof patch.requiresApiKey === 'boolean' ? patch.requiresApiKey : rec.requiresApiKey,
    lastError: patch.clearApiKey || patch.apiKey ? null : rec.lastError,
  };

  saveRawProviderRecord(updated);
  if (patch.clearApiKey) {
    deleteProviderSecret(id);
  } else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
    saveProviderSecret(id, patch.apiKey.trim());
  }
  return toPublicProvider(updated);
}

export function deleteCustomAiProvider(id: string): boolean {
  const rec = getRawProviderRecords().find((r) => r.id === id);
  if (!rec) return false;
  if (rec.builtIn) {
    throw new Error('Built-in providers cannot be deleted; disable them instead.');
  }
  db.prepare('DELETE FROM ai_providers WHERE id = ?').run(id);
  deleteProviderSecret(id);
  logHistoryEvent('ai_provider_deleted', `Removed custom AI provider: ${rec.name}.`, 'warning');
  return true;
}

export function getAiRoutingSettings(): AiRoutingSettings {
  seedAiStore();
  const row = db.prepare('SELECT value_json FROM ai_settings WHERE key = ?').get('routing') as { value_json: string } | undefined;
  if (!row) {
    saveAiRoutingSettings(DEFAULT_AI_ROUTING);
    return DEFAULT_AI_ROUTING;
  }
  try {
    const parsed = JSON.parse(row.value_json) as Partial<AiRoutingSettings>;
    return {
      mode: parsed.mode || DEFAULT_AI_ROUTING.mode,
      activeProfileId: parsed.activeProfileId || DEFAULT_AI_ROUTING.activeProfileId,
      fallbackEnabled: parsed.fallbackEnabled ?? true,
      tasks: {
        ...DEFAULT_AI_ROUTING.tasks,
        ...(parsed.tasks || {}),
      },
    };
  } catch {
    return DEFAULT_AI_ROUTING;
  }
}

export function validateTaskSelection(task: AiTaskType, selection: AiTaskSelection, providers: AiProviderConfig[]): void {
  const primary = providers.find((p) => p.id === selection.providerId);
  if (!primary) {
    throw new Error(`Provider "${selection.providerId}" for ${task} does not exist.`);
  }
  if (!primary.capabilities.includes(task)) {
    throw new Error(`Incompatible provider: ${primary.name} does not support ${task}.`);
  }
  if (selection.fallbackProviderId) {
    const fb = providers.find((p) => p.id === selection.fallbackProviderId);
    if (!fb) {
      throw new Error(`Fallback provider "${selection.fallbackProviderId}" for ${task} does not exist.`);
    }
    if (!fb.capabilities.includes(task)) {
      throw new Error(`Incompatible fallback provider: ${fb.name} does not support ${task}.`);
    }
  }
}

export function saveAiRoutingSettings(next: AiRoutingSettings): AiRoutingSettings {
  const providers = listAiProviders();
  for (const item of AI_TASK_LIST) {
    const sel = next.tasks[item.task];
    if (sel) {
      validateTaskSelection(item.task, sel, providers);
    }
  }
  const normalized: AiRoutingSettings = {
    mode: next.mode,
    activeProfileId: next.activeProfileId || 'custom-profile',
    fallbackEnabled: next.fallbackEnabled ?? true,
    tasks: {
      ...DEFAULT_AI_ROUTING.tasks,
      ...next.tasks,
    },
  };
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO ai_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
  ).run('routing', JSON.stringify(normalized), now);
  return normalized;
}

export function listAiProfiles(): AiConfigProfile[] {
  seedAiStore();
  const rows = db.prepare('SELECT data_json FROM ai_profiles ORDER BY id ASC').all() as Array<{ data_json: string }>;
  return rows.map((r) => JSON.parse(r.data_json) as AiConfigProfile);
}

export function saveCustomAiProfile(input: { name: string; description?: string; mode: AiOperatingMode; tasks: Record<AiTaskType, AiTaskSelection> }): AiConfigProfile {
  const name = (input.name || '').trim();
  if (!name) throw new Error('Profile name is required.');
  const id = `profile-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}-${crypto.randomUUID().slice(0, 5)}`;
  const profile: AiConfigProfile = {
    id,
    name,
    description: input.description?.trim() || `Saved ${input.mode} configuration profile`,
    builtIn: false,
    mode: input.mode,
    tasks: input.tasks,
  };
  db.prepare(
    'INSERT INTO ai_profiles (id, data_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at'
  ).run(profile.id, JSON.stringify(profile), new Date().toISOString());
  return profile;
}

export function applyAiProfile(profileId: string): AiRoutingSettings {
  const profile = listAiProfiles().find((p) => p.id === profileId);
  if (!profile) throw new Error('AI profile not found.');
  return saveAiRoutingSettings({
    mode: profile.mode,
    activeProfileId: profile.id,
    fallbackEnabled: profile.mode !== 'local',
    tasks: profile.tasks,
  });
}

function buildHeaders(rec: StoredProviderRecord, apiKey: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (rec.customHeadersJson) {
    try {
      const extra = JSON.parse(rec.customHeadersJson) as Record<string, unknown>;
      for (const [k, v] of Object.entries(extra)) {
        if (typeof v === 'string') headers[k] = v;
      }
    } catch {
      // ignore invalid
    }
  }
  if (rec.apiFormat === 'anthropic' && apiKey) {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else if (rec.apiFormat === 'elevenlabs' && apiKey) {
    headers['xi-api-key'] = apiKey;
  } else if (rec.apiFormat === 'azure_speech' && apiKey) {
    headers['Ocp-Apim-Subscription-Key'] = apiKey;
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (rec.organizationId) {
    headers['OpenAI-Organization'] = rec.organizationId;
  }
  return headers;
}

export async function testAiProviderConnection(providerId: string): Promise<{
  ok: boolean;
  message: string;
  latencyMs: number;
  provider: AiProviderConfig;
}> {
  const rec = getRawProviderRecords().find((r) => r.id === providerId);
  if (!rec) throw new Error('Provider not found.');
  const started = Date.now();
  const keyInfo = resolveProviderApiKey(rec);

  let ok = false;
  let message = '';

  try {
    if (!rec.enabled) {
      throw new Error(`${rec.name} is currently disabled.`);
    }
    if (rec.requiresApiKey && !keyInfo.key) {
      throw new Error(`No API key configured for ${rec.name}. Add a key or configure ${rec.envVarName || 'an API key'}.`);
    }

    if (rec.apiFormat === 'gemini') {
      if (!isGeminiConfigured() && !keyInfo.key) {
        throw new Error('GEMINI_API_KEY is not configured.');
      }
      const { GoogleGenAI } = await import('@google/genai');
      const client = new GoogleGenAI({ apiKey: keyInfo.key || process.env.GEMINI_API_KEY || '' });
      const res = await client.interactions.create({
        model: rec.defaultModel || 'gemini-helium',
        input: 'Reply with OK',
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });
      if (!res.output_text) {
        throw new Error('Gemini API returned an empty response.');
      }
      ok = true;
      message = `Connected to Gemini (${rec.defaultModel}) successfully.`;
    } else if (rec.apiFormat === 'local_ffmpeg') {
      const check = await checkBinaryVersion('ffmpeg', '-version');
      if (!check.available) throw new Error('FFmpeg binary is not installed in PATH.');
      ok = true;
      message = `Local FFmpeg ready: ${check.version}`;
    } else if (rec.apiFormat === 'local_cli') {
      if (rec.binaryCmd) {
        const res = await runProcess(rec.binaryCmd, rec.binaryArgs || ['--version'], 6000);
        ok = true;
        message = `Local engine ready (${(res.stdout || res.stderr).split('\n')[0]?.trim() || rec.binaryCmd}).`;
      } else {
        throw new Error(`Local runtime for ${rec.name} is not installed in this container.`);
      }
    } else if (rec.apiFormat === 'elevenlabs') {
      const resp = await fetch(`${rec.baseUrl}/voices`, {
        headers: buildHeaders(rec, keyInfo.key),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) throw new Error(`ElevenLabs HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
      ok = true;
      message = 'Connected to ElevenLabs API and verified voice catalog.';
    } else if (rec.apiFormat === 'google_tts') {
      const resp = await fetch(`${rec.baseUrl}/voices?key=${encodeURIComponent(keyInfo.key || '')}`, {
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) throw new Error(`Google Cloud TTS HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
      ok = true;
      message = 'Connected to Google Cloud Text-to-Speech API.';
    } else if (rec.apiFormat === 'azure_speech') {
      const region = process.env.AZURE_SPEECH_REGION || 'eastus';
      const tokenUrl = `https://${region}.api.cognitive.microsoft.com/sts/v1.0/issueToken`;
      const resp = await fetch(tokenUrl, {
        method: 'POST',
        headers: { 'Ocp-Apim-Subscription-Key': keyInfo.key || '' },
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) throw new Error(`Azure Speech HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
      ok = true;
      message = `Connected to Azure Speech (${region}).`;
    } else {
      // OpenAI / Anthropic / OpenAI-compatible
      const endpoint = `${rec.baseUrl.replace(/\/+$/, '')}/models`;
      const resp = await fetch(endpoint, {
        headers: buildHeaders(rec, keyInfo.key),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        throw new Error(`${rec.name} returned HTTP ${resp.status}: ${(await resp.text()).slice(0, 220)}`);
      }
      ok = true;
      message = `Connected to ${rec.name} (${endpoint}) successfully.`;
    }
  } catch (err) {
    ok = false;
    message = err instanceof Error ? err.message : 'Connection test failed.';
  }

  const latencyMs = Date.now() - started;
  const saved = saveRawProviderRecord({
    ...rec,
    lastTestedAt: new Date().toISOString(),
    lastError: ok ? null : message,
    lastLatencyMs: latencyMs,
  });

  return {
    ok,
    message,
    latencyMs,
    provider: toPublicProvider(saved),
  };
}

export async function fetchAiProviderModels(providerId: string): Promise<{ models: string[]; provider: AiProviderConfig }> {
  const rec = getRawProviderRecords().find((r) => r.id === providerId);
  if (!rec) throw new Error('Provider not found.');
  const keyInfo = resolveProviderApiKey(rec);
  if (rec.requiresApiKey && !keyInfo.key) {
    throw new Error(`Configure an API key for ${rec.name} before refreshing live models.`);
  }

  let models: string[] = [...rec.availableModels];
  if (rec.apiFormat === 'openai' || rec.apiFormat === 'custom_openai' || rec.apiFormat === 'anthropic') {
    const resp = await fetch(`${rec.baseUrl.replace(/\/+$/, '')}/models`, {
      headers: buildHeaders(rec, keyInfo.key),
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) {
      throw new Error(`Model refresh failed (HTTP ${resp.status}): ${(await resp.text()).slice(0, 200)}`);
    }
    const data = (await resp.json()) as { data?: Array<{ id?: string }> };
    const fetched = (data.data || []).map((m) => m.id).filter((id): id is string => Boolean(id));
    if (fetched.length > 0) {
      models = Array.from(new Set([rec.defaultModel, ...fetched.slice(0, 40)]));
    }
  } else if (rec.apiFormat === 'elevenlabs') {
    const resp = await fetch(`${rec.baseUrl}/models`, {
      headers: buildHeaders(rec, keyInfo.key),
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) throw new Error(`ElevenLabs models failed (HTTP ${resp.status}).`);
    const data = (await resp.json()) as Array<{ model_id?: string }>;
    const fetched = (Array.isArray(data) ? data : []).map((m) => m.model_id).filter((id): id is string => Boolean(id));
    if (fetched.length > 0) {
      models = Array.from(new Set([rec.defaultModel, ...fetched]));
    }
  }

  const saved = saveRawProviderRecord({
    ...rec,
    availableModels: models,
    lastTestedAt: new Date().toISOString(),
    lastError: null,
  });
  return { models, provider: toPublicProvider(saved) };
}

export interface AiExecutionTrace {
  task: AiTaskType;
  providerId: string;
  providerName: string;
  model: string;
  fallbackTriggered: boolean;
  failedProviderName: string | null;
  failureReason: string | null;
}

function selectProvidersForTask(task: AiTaskType): Array<{ provider: AiProviderConfig; model: string }> {
  const routing = getAiRoutingSettings();
  const all = listAiProviders();
  const mode = routing.mode;

  const isModeAllowed = (p: AiProviderConfig): boolean => {
    if (!p.enabled) return false;
    if (!p.capabilities.includes(task)) return false;
    if (mode === 'local') return p.isLocal;
    if (mode === 'cloud') return !p.isLocal;
    return true;
  };

  const candidates: Array<{ provider: AiProviderConfig; model: string }> = [];
  const taskCfg = routing.tasks[task];

  if (mode === 'auto') {
    // Prefer configured selection if allowed & ready, otherwise choose highest-priority ready provider
    const preferred = all.find((p) => p.id === taskCfg?.providerId && isModeAllowed(p) && (!p.requiresApiKey || p.hasApiKey));
    if (preferred) {
      candidates.push({ provider: preferred, model: taskCfg.model || preferred.defaultModel });
    }
    for (const p of all) {
      if (isModeAllowed(p) && (!p.requiresApiKey || p.hasApiKey) && !candidates.some((c) => c.provider.id === p.id)) {
        candidates.push({ provider: p, model: p.defaultModel });
      }
    }
    return candidates;
  }

  // manual / local / cloud / hybrid: honor explicit primary and fallback
  if (taskCfg?.providerId) {
    const primary = all.find((p) => p.id === taskCfg.providerId);
    if (primary) {
      if (!isModeAllowed(primary)) {
        if (mode === 'local' && !primary.isLocal) {
          throw new Error(`${primary.name} is a cloud provider and cannot run in Local Only mode.`);
        }
        if (mode === 'cloud' && primary.isLocal) {
          throw new Error(`${primary.name} is a local provider and cannot run in Cloud Only mode.`);
        }
      } else {
        candidates.push({ provider: primary, model: taskCfg.model || primary.defaultModel });
      }
    }
  }

  if (routing.fallbackEnabled && taskCfg?.fallbackProviderId) {
    const fb = all.find((p) => p.id === taskCfg.fallbackProviderId);
    if (fb && isModeAllowed(fb) && !candidates.some((c) => c.provider.id === fb.id)) {
      candidates.push({ provider: fb, model: taskCfg.fallbackModel || fb.defaultModel });
    }
  }

  // In hybrid or cloud mode with fallback enabled, also include Gemini if ready as last-resort safe fallback
  if (routing.fallbackEnabled && (mode === 'hybrid' || mode === 'cloud')) {
    const gemini = all.find((p) => p.id === 'google-gemini');
    if (gemini && isModeAllowed(gemini) && gemini.hasApiKey && !candidates.some((c) => c.provider.id === gemini.id)) {
      candidates.push({ provider: gemini, model: gemini.defaultModel });
    }
  }

  return candidates;
}

async function callOpenAiCompatibleChat(params: {
  rec: StoredProviderRecord;
  apiKey: string;
  model: string;
  system: string;
  user: string;
}): Promise<string> {
  const endpoint = `${params.rec.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: buildHeaders(params.rec, params.apiKey),
    body: JSON.stringify({
      model: params.model,
      messages: [
        { role: 'system', content: params.system },
        { role: 'user', content: params.user },
      ],
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!resp.ok) {
    throw new Error(`${params.rec.name} HTTP ${resp.status}: ${(await resp.text()).slice(0, 220)}`);
  }
  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error(`${params.rec.name} returned an empty translation response.`);
  return content;
}

async function callAnthropicChat(params: {
  rec: StoredProviderRecord;
  apiKey: string;
  model: string;
  system: string;
  user: string;
}): Promise<string> {
  const endpoint = `${params.rec.baseUrl.replace(/\/+$/, '')}/messages`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: buildHeaders(params.rec, params.apiKey),
    body: JSON.stringify({
      model: params.model,
      max_tokens: 4096,
      system: params.system,
      messages: [{ role: 'user', content: params.user }],
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!resp.ok) {
    throw new Error(`Anthropic HTTP ${resp.status}: ${(await resp.text()).slice(0, 220)}`);
  }
  const data = (await resp.json()) as { content?: Array<{ text?: string }> };
  const content = data.content?.map((c) => c.text || '').join('').trim();
  if (!content) throw new Error('Anthropic returned an empty response.');
  return content;
}

function parseJsonTranslationResponse(raw: string): Record<string, string> {
  const cleaned = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  const parsed = JSON.parse(cleaned) as {
    translations?: Array<{ id: string; translatedText: string }>;
  };
  const out: Record<string, string> = {};
  for (const item of parsed.translations || []) {
    if (item.id && typeof item.translatedText === 'string') {
      out[item.id] = item.translatedText.trim();
    }
  }
  return out;
}

export async function runAiTaskWithFallback<T>(
  task: AiTaskType,
  executor: (provider: AiProviderConfig, model: string, rec: StoredProviderRecord, apiKey: string | null) => Promise<T>
): Promise<{ data: T; trace: AiExecutionTrace }> {
  const candidates = selectProvidersForTask(task);
  if (candidates.length === 0) {
    const routing = getAiRoutingSettings();
    throw new Error(
      `No compatible AI provider is available for "${task}" in "${routing.mode}" mode. Configure a provider in Settings -> AI Mode & Providers.`
    );
  }

  const allRaw = getRawProviderRecords();
  let failedProviderName: string | null = null;
  let failureReason: string | null = null;

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const rec = allRaw.find((r) => r.id === candidate.provider.id)!;
    const keyInfo = resolveProviderApiKey(rec);
    try {
      if (rec.requiresApiKey && !keyInfo.key) {
        throw new Error(`${rec.name} API key is not configured.`);
      }
      const data = await executor(candidate.provider, candidate.model, rec, keyInfo.key);
      return {
        data,
        trace: {
          task,
          providerId: rec.id,
          providerName: rec.name,
          model: candidate.model,
          fallbackTriggered: i > 0,
          failedProviderName,
          failureReason,
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (i === 0) {
        failedProviderName = rec.name;
        failureReason = msg;
      }
      saveRawProviderRecord({
        ...rec,
        lastError: msg,
        lastTestedAt: new Date().toISOString(),
      });
      logHistoryEvent('ai_provider_fallback', `${rec.name} failed on ${task}: ${msg}`, 'warning');
      if (i === candidates.length - 1) {
        throw new Error(
          failedProviderName && i > 0
            ? `${failedProviderName} failed (${failureReason}); fallback ${rec.name} also failed (${msg}).`
            : `${rec.name} failed on ${task}: ${msg}`
        );
      }
    }
  }

  throw new Error(`No AI provider succeeded for ${task}.`);
}

export async function executeTranscription(params: {
  audioPath: string;
  hintLanguage: string;
}): Promise<{ data: { detectedLanguage: string; fullText: string }; trace: AiExecutionTrace }> {
  return runAiTaskWithFallback('transcription', async (provider, model, rec, apiKey) => {
    if (rec.apiFormat === 'gemini') {
      if (!apiKey && !isGeminiConfigured()) throw new Error('GEMINI_API_KEY is not configured.');
      return geminiTranscribeAudioFile(params.audioPath, 'audio/wav', params.hintLanguage);
    }
    if (rec.apiFormat === 'openai' || rec.apiFormat === 'custom_openai') {
      const bytes = fs.readFileSync(params.audioPath);
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: 'audio/wav' }), path.basename(params.audioPath));
      form.append('model', model.includes('whisper') ? model : 'whisper-1');
      if (params.hintLanguage && params.hintLanguage !== 'auto') {
        form.append('language', params.hintLanguage);
      }
      const headers = buildHeaders(rec, apiKey);
      delete headers['Content-Type'];
      const resp = await fetch(`${rec.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`, {
        method: 'POST',
        headers,
        body: form,
        signal: AbortSignal.timeout(60000),
      });
      if (!resp.ok) throw new Error(`${rec.name} Whisper HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
      const json = (await resp.json()) as { text?: string; language?: string };
      const fullText = (json.text || '').trim();
      if (!fullText) throw new Error(`${rec.name} returned empty transcription.`);
      return {
        detectedLanguage: json.language || (params.hintLanguage !== 'auto' ? params.hintLanguage : 'en'),
        fullText,
      };
    }
    if (rec.apiFormat === 'local_cli') {
      if (rec.id === 'faster-whisper') {
        const check = await checkBinaryVersion('python3', '-c');
        if (!check.available) throw new Error('Python 3 / faster-whisper is not installed.');
        const script = [
          'import sys, json',
          'from faster_whisper import WhisperModel',
          'm = WhisperModel(sys.argv[2], device="auto")',
          'segs, info = m.transcribe(sys.argv[1], language=None if sys.argv[3]=="auto" else sys.argv[3])',
          'txt = " ".join(s.text.strip() for s in segs)',
          'print(json.dumps({"language": info.language or "en", "text": txt}))',
        ].join('; ');
        const res = await runProcess('python3', ['-c', script, params.audioPath, model || 'medium', params.hintLanguage || 'auto'], 180000);
        const parsed = JSON.parse(res.stdout.trim()) as { language?: string; text?: string };
        if (!parsed.text?.trim()) throw new Error('faster-whisper returned empty transcript.');
        return { detectedLanguage: parsed.language || 'en', fullText: parsed.text.trim() };
      }
      throw new Error(`${provider.name} local engine is not installed in this environment.`);
    }
    throw new Error(`${provider.name} does not implement audio transcription.`);
  });
}

export async function executeTranslation(params: {
  segments: TranscriptSegment[];
  sourceLanguage: string;
  targetLanguage: string;
  style: TranslationStyle;
  glossary?: string;
}): Promise<{ data: Record<string, string>; trace: AiExecutionTrace }> {
  return runAiTaskWithFallback('translation', async (provider, model, rec, apiKey) => {
    if (rec.apiFormat === 'gemini') {
      if (!apiKey && !isGeminiConfigured()) throw new Error('GEMINI_API_KEY is not configured.');
      return geminiTranslateSegments(params);
    }
    const sourceLang = getLanguageByCode(params.sourceLanguage);
    const targetLang = getLanguageByCode(params.targetLanguage);
    const system = `Translate video dubbing segments from ${sourceLang.name} to ${targetLang.name} (${targetLang.nativeName}) in ${params.style} style. Glossary: ${params.glossary || 'none'}. Return strict JSON: {"translations":[{"id":"...","translatedText":"..."}]}.`;
    const user = JSON.stringify(params.segments.map((s) => ({ id: s.id, speaker: s.speaker, text: s.sourceText })));

    if (rec.apiFormat === 'anthropic') {
      const raw = await callAnthropicChat({ rec, apiKey: apiKey || '', model, system, user });
      return parseJsonTranslationResponse(raw);
    }
    if (rec.apiFormat === 'openai' || rec.apiFormat === 'custom_openai') {
      const raw = await callOpenAiCompatibleChat({ rec, apiKey: apiKey || '', model, system, user });
      return parseJsonTranslationResponse(raw);
    }
    throw new Error(`${provider.name} does not support text translation.`);
  });
}

export async function executeSpeechSynthesis(params: {
  text: string;
  voiceId: string;
  languageCode: string;
  stylePrompt?: string;
}): Promise<{ data: Buffer; trace: AiExecutionTrace }> {
  const lang = getLanguageByCode(params.languageCode);
  const voice = getVoiceById(params.voiceId);

  return runAiTaskWithFallback('tts', async (provider, model, rec, apiKey) => {
    if (rec.apiFormat === 'gemini') {
      if (!apiKey && !isGeminiConfigured()) throw new Error('GEMINI_API_KEY is not configured.');
      return geminiGenerateSpeechWav({
        text: params.text,
        voice: voice.geminiVoice,
        languageBcp47: lang.bcp47,
        stylePrompt: params.stylePrompt || voice.style,
      });
    }
    if (rec.apiFormat === 'openai' || rec.apiFormat === 'custom_openai') {
      const resp = await fetch(`${rec.baseUrl.replace(/\/+$/, '')}/audio/speech`, {
        method: 'POST',
        headers: buildHeaders(rec, apiKey),
        body: JSON.stringify({
          model: model.includes('tts') ? model : 'gpt-4o-mini-tts',
          voice: voice.gender === 'male' ? 'onyx' : 'alloy',
          input: params.text,
          response_format: 'wav',
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (!resp.ok) throw new Error(`${rec.name} TTS HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
      return Buffer.from(await resp.arrayBuffer());
    }
    if (rec.apiFormat === 'elevenlabs') {
      const defaultVoice = '21m00Tcm4TlvDq8ikWAM';
      const resp = await fetch(`${rec.baseUrl}/text-to-speech/${defaultVoice}?output_format=pcm_24000`, {
        method: 'POST',
        headers: buildHeaders(rec, apiKey),
        body: JSON.stringify({
          text: params.text,
          model_id: model || 'eleven_multilingual_v2',
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (!resp.ok) throw new Error(`ElevenLabs TTS HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
      return Buffer.from(await resp.arrayBuffer());
    }
    throw new Error(`${provider.name} is not installed or configured for TTS in this environment.`);
  });
}
