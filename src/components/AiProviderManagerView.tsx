import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  KeyRound,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Zap,
} from 'lucide-react';
import { studioApi } from '../utils/api';
import type {
  AiConfigProfile,
  AiOperatingMode,
  AiProviderApiFormat,
  AiProviderCategory,
  AiProviderConfig,
  AiRoutingSettings,
  AiTaskType,
} from '../types/studio';

type ToastFn = (msg: string, tone?: 'info' | 'success' | 'error') => void;

const MODE_OPTIONS: Array<{ value: AiOperatingMode; title: string; desc: string }> = [
  { value: 'auto', title: 'Auto', desc: 'Automatically selects the best ready provider per task with fallback.' },
  { value: 'manual', title: 'Manual', desc: 'Strictly uses your explicit primary provider and model per task.' },
  { value: 'local', title: 'Local', desc: 'Prefers local engines (Ollama, Whisper, Piper, Edge, FFmpeg) only.' },
  { value: 'cloud', title: 'Cloud', desc: 'Uses cloud neural APIs (Gemini, OpenAI, Claude, ElevenLabs, DeepL).' },
  { value: 'hybrid', title: 'Hybrid', desc: 'Mixes local speech/audio tools with cloud translation or TTS.' },
];

const CATEGORY_OPTIONS: Array<{ value: AiProviderCategory; label: string }> = [
  { value: 'multimodal', label: 'Multimodal (Speech + Text + TTS)' },
  { value: 'text_translation', label: 'Text & Subtitle Translation' },
  { value: 'speech_recognition', label: 'Speech Recognition (ASR)' },
  { value: 'tts', label: 'Text-to-Speech (TTS)' },
  { value: 'speaker_detection', label: 'Speaker Diarization' },
  { value: 'audio_enhancement', label: 'Audio Enhancement' },
];

const API_FORMAT_OPTIONS: Array<{ value: AiProviderApiFormat; label: string }> = [
  { value: 'custom_openai', label: 'Custom OpenAI-Compatible' },
  { value: 'openai', label: 'OpenAI API' },
  { value: 'anthropic', label: 'Anthropic Claude API' },
  { value: 'gemini', label: 'Google Gemini API' },
  { value: 'elevenlabs', label: 'ElevenLabs API' },
  { value: 'google_tts', label: 'Google Cloud TTS' },
  { value: 'azure_speech', label: 'Azure Speech Services' },
  { value: 'local_cli', label: 'Local CLI / Server' },
];

const ALL_CAPABILITIES: Array<{ value: AiTaskType; label: string }> = [
  { value: 'transcription', label: 'Speech Transcription' },
  { value: 'language_detection', label: 'Language Detection' },
  { value: 'translation', label: 'Text Translation' },
  { value: 'context_correction', label: 'Context & Grammar' },
  { value: 'tts', label: 'Voice Generation (TTS)' },
  { value: 'speaker_recognition', label: 'Speaker Detection' },
  { value: 'subtitle_translation', label: 'Subtitle Translation' },
  { value: 'audio_enhancement', label: 'Audio Cleanup' },
  { value: 'quality_check', label: 'Quality Assurance' },
];

export function AiProviderManagerView({ onToast }: { onToast: ToastFn }) {
  const [loading, setLoading] = useState(true);
  const [routing, setRouting] = useState<AiRoutingSettings | null>(null);
  const [providers, setProviders] = useState<AiProviderConfig[]>([]);
  const [profiles, setProfiles] = useState<AiConfigProfile[]>([]);
  const [tasks, setTasks] = useState<Array<{ task: AiTaskType; label: string; description: string }>>([]);

  const [filterScope, setFilterScope] = useState<'all' | 'ready' | 'cloud' | 'local' | 'custom'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [savingRouting, setSavingRouting] = useState(false);

  // Key entry drafts (write-only; cleared immediately after saving to encrypted server vault)
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [modelAddDrafts, setModelAddDrafts] = useState<Record<string, string>>({});
  const [baseUrlDrafts, setBaseUrlDrafts] = useState<Record<string, string>>({});

  // Profile save state
  const [newProfileName, setNewProfileName] = useState('');

  // Custom provider modal/panel state
  const [showAddForm, setShowAddForm] = useState(false);
  const [customForm, setCustomForm] = useState({
    name: '',
    category: 'text_translation' as AiProviderCategory,
    apiFormat: 'custom_openai' as AiProviderApiFormat,
    isLocal: false,
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    availableModelsText: 'gpt-4o-mini, gpt-4o',
    capabilities: ['translation', 'subtitle_translation', 'context_correction'] as AiTaskType[],
    requiresApiKey: true,
    apiKey: '',
    organizationId: '',
    customHeadersJson: '',
    description: '',
  });
  const [creatingCustom, setCreatingCustom] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const res = await studioApi.getAiSettings();
      setRouting(res.routing);
      setProviders(res.providers);
      setProfiles(res.profiles);
      setTasks(res.tasks);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load AI provider configuration.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const persistRouting = async (next: AiRoutingSettings, toastMsg?: string) => {
    setSavingRouting(true);
    try {
      const res = await studioApi.updateAiSettings(next);
      setRouting(res.routing);
      setProviders(res.providers);
      setProfiles(res.profiles);
      if (toastMsg) onToast(toastMsg, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save AI routing settings.', 'error');
    } finally {
      setSavingRouting(false);
    }
  };

  const handleModeChange = (mode: AiOperatingMode) => {
    if (!routing) return;
    void persistRouting({ ...routing, mode }, `Switched AI operating mode to ${mode.toUpperCase()}.`);
  };

  const handleApplyProfile = async (profileId: string) => {
    try {
      const res = await studioApi.applyAiProfile(profileId);
      setRouting(res.routing);
      setProviders(res.providers);
      setProfiles(res.profiles);
      onToast('Applied AI configuration profile.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to apply profile.', 'error');
    }
  };

  const handleSaveProfile = async () => {
    if (!routing || !newProfileName.trim()) {
      onToast('Enter a profile name first.', 'error');
      return;
    }
    try {
      const res = await studioApi.saveAiProfile({
        name: newProfileName.trim(),
        mode: routing.mode,
        tasks: routing.tasks,
      });
      setProfiles(res.profiles);
      setNewProfileName('');
      onToast(`Saved AI profile "${res.profile.name}".`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save AI profile.', 'error');
    }
  };

  const handleTaskFieldChange = (
    task: AiTaskType,
    field: 'providerId' | 'model' | 'fallbackProviderId' | 'fallbackModel',
    value: string
  ) => {
    if (!routing) return;
    const current = routing.tasks[task];
    const nextSel = { ...current };

    if (field === 'providerId') {
      const prov = providers.find((p) => p.id === value);
      nextSel.providerId = value;
      nextSel.model = prov?.defaultModel || prov?.availableModels[0] || current.model;
    } else if (field === 'model') {
      nextSel.model = value;
    } else if (field === 'fallbackProviderId') {
      if (!value) {
        nextSel.fallbackProviderId = null;
        nextSel.fallbackModel = null;
      } else {
        const prov = providers.find((p) => p.id === value);
        nextSel.fallbackProviderId = value;
        nextSel.fallbackModel = prov?.defaultModel || prov?.availableModels[0] || null;
      }
    } else if (field === 'fallbackModel') {
      nextSel.fallbackModel = value || null;
    }

    const updated: AiRoutingSettings = {
      ...routing,
      tasks: {
        ...routing.tasks,
        [task]: nextSel,
      },
    };
    setRouting(updated);
    void persistRouting(updated);
  };

  const handleTestProvider = async (id: string) => {
    setTestingId(id);
    try {
      const res = await studioApi.testAiProvider(id);
      if (res.provider) {
        setProviders((prev) => prev.map((p) => (p.id === id ? res.provider! : p)));
      } else {
        await loadData();
      }
      onToast(
        res.ok ? `${res.message} (${res.latencyMs} ms)` : res.message,
        res.ok ? 'success' : 'error'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Connection test failed.', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleRefreshModels = async (id: string) => {
    setRefreshingId(id);
    try {
      const res = await studioApi.refreshAiProviderModels(id);
      setProviders((prev) => prev.map((p) => (p.id === id ? res.provider : p)));
      onToast(`Loaded ${res.models.length} model(s) from provider.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to refresh models.', 'error');
    } finally {
      setRefreshingId(null);
    }
  };

  const handleSaveApiKey = async (providerId: string) => {
    const raw = (keyDrafts[providerId] || '').trim();
    if (!raw) {
      onToast('Paste a valid API key before saving.', 'error');
      return;
    }
    try {
      const res = await studioApi.updateAiProvider(providerId, { apiKey: raw });
      setProviders(res.providers);
      setKeyDrafts((prev) => ({ ...prev, [providerId]: '' }));
      onToast('API key encrypted and stored in server vault.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save API key.', 'error');
    }
  };

  const handleClearApiKey = async (providerId: string) => {
    try {
      const res = await studioApi.updateAiProvider(providerId, { clearApiKey: true });
      setProviders(res.providers);
      onToast('Removed stored vault API key.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove key.', 'error');
    }
  };

  const handleAddCustomModel = async (prov: AiProviderConfig) => {
    const modelName = (modelAddDrafts[prov.id] || '').trim();
    if (!modelName) return;
    const merged = Array.from(new Set([...prov.availableModels, modelName]));
    try {
      const res = await studioApi.updateAiProvider(prov.id, {
        availableModels: merged,
        defaultModel: modelName,
      });
      setProviders(res.providers);
      setModelAddDrafts((prev) => ({ ...prev, [prov.id]: '' }));
      onToast(`Added model "${modelName}" to ${prov.name}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to add model.', 'error');
    }
  };

  const handleSaveBaseUrl = async (prov: AiProviderConfig) => {
    const nextUrl = (baseUrlDrafts[prov.id] ?? prov.baseUrl).trim();
    if (!nextUrl) return;
    try {
      const res = await studioApi.updateAiProvider(prov.id, { baseUrl: nextUrl });
      setProviders(res.providers);
      onToast(`Updated endpoint for ${prov.name}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Invalid endpoint URL.', 'error');
    }
  };

  const handleCreateCustomProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customForm.name.trim() || !customForm.baseUrl.trim() || !customForm.defaultModel.trim()) {
      onToast('Provider name, Base URL, and Default Model are required.', 'error');
      return;
    }
    if (customForm.capabilities.length === 0) {
      onToast('Select at least one capability.', 'error');
      return;
    }
    setCreatingCustom(true);
    try {
      const models = customForm.availableModelsText
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
      const res = await studioApi.addAiProvider({
        name: customForm.name.trim(),
        category: customForm.category,
        apiFormat: customForm.apiFormat,
        isLocal: customForm.isLocal,
        baseUrl: customForm.baseUrl.trim(),
        defaultModel: customForm.defaultModel.trim(),
        availableModels: models.length > 0 ? models : [customForm.defaultModel.trim()],
        capabilities: customForm.capabilities,
        requiresApiKey: customForm.requiresApiKey,
        apiKey: customForm.apiKey.trim() || undefined,
        organizationId: customForm.organizationId.trim() || undefined,
        customHeadersJson: customForm.customHeadersJson.trim() || undefined,
        description: customForm.description.trim() || undefined,
      });
      setProviders(res.providers);
      setShowAddForm(false);
      setCustomForm({
        name: '',
        category: 'text_translation',
        apiFormat: 'custom_openai',
        isLocal: false,
        baseUrl: 'https://api.openai.com/v1',
        defaultModel: 'gpt-4o-mini',
        availableModelsText: 'gpt-4o-mini, gpt-4o',
        capabilities: ['translation', 'subtitle_translation', 'context_correction'],
        requiresApiKey: true,
        apiKey: '',
        organizationId: '',
        customHeadersJson: '',
        description: '',
      });
      onToast(`Added custom AI provider "${res.provider.name}".`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not create custom provider.', 'error');
    } finally {
      setCreatingCustom(false);
    }
  };

  const handleDeleteCustomProvider = async (prov: AiProviderConfig) => {
    try {
      const res = await studioApi.deleteAiProvider(prov.id);
      setProviders(res.providers);
      onToast(`Deleted custom provider "${prov.name}".`, 'info');
      void loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Cannot delete provider.', 'error');
    }
  };

  const filteredProviders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return providers.filter((p) => {
      if (filterScope === 'ready' && p.status !== 'ready') return false;
      if (filterScope === 'cloud' && p.isLocal) return false;
      if (filterScope === 'local' && !p.isLocal) return false;
      if (filterScope === 'custom' && p.builtIn) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.defaultModel.toLowerCase().includes(q) ||
        p.capabilities.some((c) => c.includes(q))
      );
    });
  }, [providers, filterScope, searchQuery]);

  if (loading || !routing) {
    return (
      <div className="panel-hairline rounded-xl p-8 text-sm text-[#A0A7B4]">
        Loading AI Operating Mode & Provider Manager...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 1. AI Operating Mode Switcher */}
      <section className="panel-hairline rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">AI Operating Mode</h2>
            <p className="text-xs text-[#A0A7B4]">
              Choose how FOREVER Translate Studio routes transcription, translation, TTS, and audio enhancement tasks.
            </p>
          </div>
          {savingRouting && <span className="text-xs text-[#B7F36B]">Saving routing...</span>}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {MODE_OPTIONS.map((opt) => {
            const active = routing.mode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleModeChange(opt.value)}
                className={`p-3.5 rounded-xl border text-left transition-colors ${
                  active
                    ? 'border-[#B7F36B] bg-[#B7F36B]/10'
                    : 'border-[#252B36] bg-[#0B0E14] hover:border-[#363F4E]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className={`text-sm font-semibold ${active ? 'text-[#B7F36B]' : 'text-white'}`}>
                    {opt.title}
                  </span>
                  {active && <CheckCircle2 className="w-4 h-4 text-[#B7F36B]" />}
                </div>
                <p className="text-xs text-[#A0A7B4] mt-1.5 leading-relaxed">{opt.desc}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Profiles Bar */}
      <section className="panel-hairline rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">AI Configuration Profiles</h2>
            <p className="text-xs text-[#A0A7B4]">Switch presets or save your current task routing as a custom profile.</p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newProfileName}
              onChange={(e) => setNewProfileName(e.target.value)}
              placeholder="New profile name..."
              className="input-studio rounded-lg px-3 py-1.5 text-xs w-44"
            />
            <button
              type="button"
              onClick={() => void handleSaveProfile()}
              className="px-3 py-1.5 rounded-lg border border-[#252B36] text-xs font-medium text-white hover:border-[#B7F36B] flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5 text-[#B7F36B]" /> Save Profile
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2.5">
          {profiles.map((prof) => {
            const active = routing.activeProfileId === prof.id;
            return (
              <button
                key={prof.id}
                type="button"
                onClick={() => void handleApplyProfile(prof.id)}
                className={`px-3.5 py-2 rounded-lg border text-left transition-colors ${
                  active
                    ? 'border-[#B7F36B] bg-[#B7F36B]/12 text-white'
                    : 'border-[#252B36] bg-[#0B0E14] text-[#A0A7B4] hover:text-white'
                }`}
              >
                <div className="text-xs font-semibold">{prof.name}</div>
                <div className="text-[11px] opacity-75">{prof.mode.toUpperCase()} mode</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. 9-Task Capability-Filtered Routing Matrix */}
      <section className="panel-hairline rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#252B36] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">Task-Based AI Routing & Automatic Fallback</h2>
            <p className="text-xs text-[#A0A7B4]">
              Dropdowns automatically show only providers verified to support each task capability.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-white cursor-pointer">
            <input
              type="checkbox"
              checked={routing.fallbackEnabled}
              onChange={(e) => void persistRouting({ ...routing, fallbackEnabled: e.target.checked })}
              className="accent-[#B7F36B]"
            />
            Automatic fallback if primary fails
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[820px]">
            <thead>
              <tr className="border-b border-[#252B36] text-xs text-[#A0A7B4]">
                <th className="py-3 px-4 font-medium">AI Task</th>
                <th className="py-3 px-4 font-medium">Primary Provider</th>
                <th className="py-3 px-4 font-medium">Primary Model</th>
                <th className="py-3 px-4 font-medium">Fallback Provider</th>
                <th className="py-3 px-4 font-medium">Fallback Model</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A202B] text-xs">
              {tasks.map((t) => {
                const sel = routing.tasks[t.task];
                const compatible = providers.filter((p) => p.capabilities.includes(t.task));
                const primaryProv = providers.find((p) => p.id === sel?.providerId);
                const fallbackProv = sel?.fallbackProviderId
                  ? providers.find((p) => p.id === sel.fallbackProviderId)
                  : null;
                const primaryReady = primaryProv && primaryProv.enabled && primaryProv.status === 'ready';

                return (
                  <tr key={t.task} className="hover:bg-[#141822]">
                    <td className="py-3 px-4 align-top">
                      <div className="font-semibold text-white">{t.label}</div>
                      <div className="text-[11px] text-[#6C7484] mt-0.5">{t.description}</div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <select
                        aria-label={`Primary provider for ${t.label}`}
                        value={sel?.providerId || ''}
                        onChange={(e) => handleTaskFieldChange(t.task, 'providerId', e.target.value)}
                        className="input-studio w-full rounded-md px-2.5 py-1.5 text-xs"
                      >
                        {compatible.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.isLocal ? 'Local' : 'Cloud'} · {p.status === 'ready' ? 'Ready' : p.status})
                          </option>
                        ))}
                      </select>
                      {!primaryReady && primaryProv && (
                        <p className="text-[11px] text-amber-300 mt-1 flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          {primaryProv.status === 'unconfigured' ? 'API key required' : 'Not available here; fallback will run'}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 align-top">
                      <select
                        aria-label={`Primary model for ${t.label}`}
                        value={sel?.model || ''}
                        onChange={(e) => handleTaskFieldChange(t.task, 'model', e.target.value)}
                        className="input-studio w-full rounded-md px-2.5 py-1.5 text-xs font-mono"
                      >
                        {(primaryProv?.availableModels.length ? primaryProv.availableModels : [sel?.model || 'default']).map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <select
                        aria-label={`Fallback provider for ${t.label}`}
                        value={sel?.fallbackProviderId || ''}
                        onChange={(e) => handleTaskFieldChange(t.task, 'fallbackProviderId', e.target.value)}
                        className="input-studio w-full rounded-md px-2.5 py-1.5 text-xs"
                      >
                        <option value="">None</option>
                        {compatible
                          .filter((p) => p.id !== sel?.providerId)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({p.isLocal ? 'Local' : 'Cloud'})
                            </option>
                          ))}
                      </select>
                    </td>
                    <td className="py-3 px-4 align-top">
                      {fallbackProv ? (
                        <select
                          aria-label={`Fallback model for ${t.label}`}
                          value={sel?.fallbackModel || ''}
                          onChange={(e) => handleTaskFieldChange(t.task, 'fallbackModel', e.target.value)}
                          className="input-studio w-full rounded-md px-2.5 py-1.5 text-xs font-mono"
                        >
                          {fallbackProv.availableModels.map((m) => (
                            <option key={m} value={m}>{m}</option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-[#6C7484]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 4. Providers Library + Add Custom Provider */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">
              AI Providers & Encrypted Key Vault ({providers.length})
            </h2>
            <p className="text-xs text-[#A0A7B4]">
              API keys are encrypted with AES-256-GCM on the server and never exposed to browser storage.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="btn-accent px-4 py-2 rounded-lg text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {showAddForm ? 'Close Custom Provider Form' : 'Add Custom AI Provider'}
          </button>
        </div>

        {/* Add Custom Provider Form */}
        {showAddForm && (
          <form onSubmit={(e) => void handleCreateCustomProvider(e)} className="panel-hairline rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-white">Register Custom AI Endpoint / Local Server</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <label className="space-y-1 text-xs text-[#A0A7B4]">
                <span>Provider Name *</span>
                <input
                  type="text"
                  required
                  value={customForm.name}
                  onChange={(e) => setCustomForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. OpenRouter / Custom Ollama"
                  className="input-studio w-full rounded-lg px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1 text-xs text-[#A0A7B4]">
                <span>Category *</span>
                <select
                  value={customForm.category}
                  onChange={(e) => setCustomForm((f) => ({ ...f, category: e.target.value as AiProviderCategory }))}
                  className="input-studio w-full rounded-lg px-3 py-2 text-xs"
                >
                  {CATEGORY_OPTIONS.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-xs text-[#A0A7B4]">
                <span>API Protocol *</span>
                <select
                  value={customForm.apiFormat}
                  onChange={(e) => setCustomForm((f) => ({ ...f, apiFormat: e.target.value as AiProviderApiFormat }))}
                  className="input-studio w-full rounded-lg px-3 py-2 text-xs"
                >
                  {API_FORMAT_OPTIONS.map((a) => (
                    <option key={a.value} value={a.value}>{a.label}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-xs text-[#A0A7B4]">
                <span>API Base URL *</span>
                <input
                  type="text"
                  required
                  value={customForm.baseUrl}
                  onChange={(e) => setCustomForm((f) => ({ ...f, baseUrl: e.target.value }))}
                  placeholder="https://api.example.com/v1"
                  className="input-studio w-full rounded-lg px-3 py-2 text-xs font-mono"
                />
              </label>
              <label className="space-y-1 text-xs text-[#A0A7B4]">
                <span>Default Model Name *</span>
                <input
                  type="text"
                  required
                  value={customForm.defaultModel}
                  onChange={(e) => setCustomForm((f) => ({ ...f, defaultModel: e.target.value }))}
                  placeholder="e.g. gpt-4o-mini or qwen2.5:14b"
                  className="input-studio w-full rounded-lg px-3 py-2 text-xs font-mono"
                />
              </label>
              <label className="space-y-1 text-xs text-[#A0A7B4]">
                <span>Available Models (comma-separated)</span>
                <input
                  type="text"
                  value={customForm.availableModelsText}
                  onChange={(e) => setCustomForm((f) => ({ ...f, availableModelsText: e.target.value }))}
                  className="input-studio w-full rounded-lg px-3 py-2 text-xs font-mono"
                />
              </label>
              <label className="space-y-1 text-xs text-[#A0A7B4]">
                <span>API Key (write-only, encrypted)</span>
                <input
                  type="password"
                  value={customForm.apiKey}
                  onChange={(e) => setCustomForm((f) => ({ ...f, apiKey: e.target.value }))}
                  placeholder={customForm.requiresApiKey ? 'sk-...' : 'Optional for local servers'}
                  className="input-studio w-full rounded-lg px-3 py-2 text-xs font-mono"
                />
              </label>
              <label className="space-y-1 text-xs text-[#A0A7B4]">
                <span>Organization ID (optional)</span>
                <input
                  type="text"
                  value={customForm.organizationId}
                  onChange={(e) => setCustomForm((f) => ({ ...f, organizationId: e.target.value }))}
                  className="input-studio w-full rounded-lg px-3 py-2 text-xs font-mono"
                />
              </label>
              <label className="space-y-1 text-xs text-[#A0A7B4]">
                <span>Custom Headers JSON (optional)</span>
                <input
                  type="text"
                  value={customForm.customHeadersJson}
                  onChange={(e) => setCustomForm((f) => ({ ...f, customHeadersJson: e.target.value }))}
                  placeholder='{"X-Custom":"value"}'
                  className="input-studio w-full rounded-lg px-3 py-2 text-xs font-mono"
                />
              </label>
            </div>

            <div className="space-y-2">
              <p className="text-xs text-[#A0A7B4]">Capabilities *</p>
              <div className="flex flex-wrap gap-2">
                {ALL_CAPABILITIES.map((cap) => {
                  const checked = customForm.capabilities.includes(cap.value);
                  return (
                    <label
                      key={cap.value}
                      className={`px-2.5 py-1.5 rounded-md border text-xs cursor-pointer flex items-center gap-1.5 ${
                        checked ? 'border-[#B7F36B] bg-[#B7F36B]/10 text-white' : 'border-[#252B36] text-[#A0A7B4]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setCustomForm((f) => ({
                            ...f,
                            capabilities: checked
                              ? f.capabilities.filter((c) => c !== cap.value)
                              : [...f.capabilities, cap.value],
                          }))
                        }
                        className="accent-[#B7F36B]"
                      />
                      {cap.label}
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[#1A202B]">
              <div className="flex items-center gap-4 text-xs text-white">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={customForm.isLocal}
                    onChange={(e) => setCustomForm((f) => ({ ...f, isLocal: e.target.checked }))}
                    className="accent-[#B7F36B]"
                  />
                  Local / Offline Endpoint
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={customForm.requiresApiKey}
                    onChange={(e) => setCustomForm((f) => ({ ...f, requiresApiKey: e.target.checked }))}
                    className="accent-[#B7F36B]"
                  />
                  Requires API Key
                </label>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-3.5 py-2 rounded-lg border border-[#252B36] text-xs text-[#A0A7B4] hover:text-white"
                >
                  Cancel
                </button>
                <button type="submit" disabled={creatingCustom} className="btn-accent px-4 py-2 rounded-lg text-xs">
                  {creatingCustom ? 'Saving...' : 'Create Provider'}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'ready', label: 'Ready' },
                { id: 'cloud', label: 'Cloud' },
                { id: 'local', label: 'Local' },
                { id: 'custom', label: 'Custom' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterScope(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs border transition-colors ${
                  filterScope === tab.id
                    ? 'border-[#B7F36B] bg-[#B7F36B]/15 text-[#B7F36B]'
                    : 'border-[#252B36] bg-[#11151D] text-[#A0A7B4] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-[#6C7484] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search providers or capabilities..."
              className="input-studio w-full rounded-lg pl-8 pr-3 py-1.5 text-xs"
            />
          </div>
        </div>

        {/* Provider Cards Grid */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {filteredProviders.map((prov) => (
            <div key={prov.id} className="panel-hairline rounded-xl p-5 space-y-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-semibold text-white">{prov.name}</h3>
                    <span className="text-[11px] font-mono text-[#A0A7B4]">
                      {prov.isLocal ? 'Local' : 'Cloud'} · {prov.apiFormat}
                    </span>
                    {!prov.builtIn && (
                      <span className="text-[11px] font-medium text-[#B7F36B]">Custom</span>
                    )}
                  </div>
                  <p className="text-xs text-[#A0A7B4] mt-1 leading-relaxed">{prov.description}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <label className="flex items-center gap-1.5 text-xs text-[#A0A7B4] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prov.enabled}
                      onChange={(e) =>
                        void studioApi
                          .updateAiProvider(prov.id, { enabled: e.target.checked })
                          .then((res) => setProviders(res.providers))
                      }
                      className="accent-[#B7F36B]"
                    />
                    Enabled
                  </label>
                  {!prov.builtIn && (
                    <button
                      type="button"
                      aria-label={`Delete provider ${prov.name}`}
                      onClick={() => void handleDeleteCustomProvider(prov)}
                      className="p-1 text-[#6C7484] hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                <span
                  className={`font-medium ${
                    prov.status === 'ready'
                      ? 'text-[#B7F36B]'
                      : prov.status === 'error'
                        ? 'text-red-400'
                        : 'text-amber-300'
                  }`}
                >
                  Status: {prov.status === 'ready' ? 'Ready' : prov.status === 'unconfigured' ? 'API Key Needed' : prov.status}
                </span>
                <span className="text-[#A0A7B4] font-mono">
                  Default: {prov.defaultModel}
                </span>
                {prov.lastLatencyMs !== null && (
                  <span className="text-[#6C7484] font-mono tabular-nums">{prov.lastLatencyMs} ms</span>
                )}
                {prov.hasApiKey && (
                  <span className="text-[#A0A7B4] font-mono flex items-center gap-1">
                    <KeyRound className="w-3 h-3 text-[#B7F36B]" />
                    {prov.keySource === 'env' ? 'Env Secret' : 'Vault'} ({prov.maskedKey || 'configured'})
                  </span>
                )}
              </div>

              {prov.lastError && (
                <p className="text-xs text-red-300 bg-[#1A1013] border border-red-500/30 rounded-lg px-3 py-2">
                  {prov.lastError}
                </p>
              )}

              {/* Endpoint & Model quick configuration */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    aria-label={`${prov.name} endpoint URL`}
                    value={baseUrlDrafts[prov.id] ?? prov.baseUrl}
                    onChange={(e) => setBaseUrlDrafts((prev) => ({ ...prev, [prov.id]: e.target.value }))}
                    onBlur={() => void handleSaveBaseUrl(prov)}
                    className="input-studio flex-1 rounded-md px-2.5 py-1.5 text-xs font-mono"
                    placeholder="Endpoint URL or CLI command"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={modelAddDrafts[prov.id] || ''}
                    onChange={(e) => setModelAddDrafts((prev) => ({ ...prev, [prov.id]: e.target.value }))}
                    placeholder="Add custom model ID..."
                    className="input-studio flex-1 rounded-md px-2.5 py-1.5 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddCustomModel(prov)}
                    className="px-2.5 py-1.5 rounded-md border border-[#252B36] text-xs text-white hover:border-[#B7F36B] whitespace-nowrap"
                  >
                    Add Model
                  </button>
                </div>
              </div>

              {/* API Key Vault Input (never echoes raw key) */}
              {prov.requiresApiKey && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={keyDrafts[prov.id] || ''}
                    onChange={(e) => setKeyDrafts((prev) => ({ ...prev, [prov.id]: e.target.value }))}
                    placeholder={prov.hasApiKey ? 'Replace encrypted API key...' : `Enter ${prov.name} API key...`}
                    className="input-studio flex-1 min-w-[200px] rounded-md px-2.5 py-1.5 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveApiKey(prov.id)}
                    className="px-3 py-1.5 rounded-md border border-[#252B36] text-xs text-[#B7F36B] hover:border-[#B7F36B] whitespace-nowrap"
                  >
                    Save Key
                  </button>
                  {prov.keySource === 'vault' && (
                    <button
                      type="button"
                      onClick={() => void handleClearApiKey(prov.id)}
                      className="px-2.5 py-1.5 rounded-md border border-[#252B36] text-xs text-[#A0A7B4] hover:text-red-400 whitespace-nowrap"
                    >
                      Clear Key
                    </button>
                  )}
                </div>
              )}

              {/* Actions Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1A202B]">
                <span className="text-[11px] text-[#6C7484] flex items-center gap-1">
                  <Cpu className="w-3 h-3" />
                  {prov.capabilities.join(' · ')}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={refreshingId === prov.id}
                    onClick={() => void handleRefreshModels(prov.id)}
                    className="px-2.5 py-1.5 rounded-md border border-[#252B36] text-xs text-[#A0A7B4] hover:text-white flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3 h-3 ${refreshingId === prov.id ? 'animate-spin' : ''}`} />
                    Models ({prov.availableModels.length})
                  </button>
                  <button
                    type="button"
                    disabled={testingId === prov.id}
                    onClick={() => void handleTestProvider(prov.id)}
                    className="px-3 py-1.5 rounded-md bg-[#1C2230] border border-[#252B36] text-xs font-medium text-white hover:border-[#B7F36B] flex items-center gap-1"
                  >
                    <Zap className="w-3 h-3 text-[#B7F36B]" />
                    {testingId === prov.id ? 'Testing...' : 'Test Connection'}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
