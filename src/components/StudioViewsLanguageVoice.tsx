import { useState } from 'react';
import { Plus, Trash2, Volume2 } from 'lucide-react';
import {
  STUDIO_LANGUAGES,
  STUDIO_VOICES,
  getLanguageByCode,
} from '../data/catalog';
import { studioApi } from '../utils/api';
import { formatTimecode } from '../utils/studioMath';
import type {
  SpeakerProfile,
  StudioProject,
  TranscriptSegment,
  TranslationStyle,
} from '../types/studio';

type ToastFn = (msg: string, tone?: 'info' | 'success' | 'error') => void;

/* -------------------------------------------------------------------------- */
/*                       6. LANGUAGE STUDIO (TRANSLATION)                     */
/* -------------------------------------------------------------------------- */
export function LanguageStudioView({
  project,
  geminiConfigured,
  onSaveProject,
  onToast,
}: {
  project: StudioProject | null;
  geminiConfigured: boolean;
  onSaveProject: (id: string, patch: Partial<StudioProject>) => Promise<void>;
  onToast: ToastFn;
}) {
  const [targetLang, setTargetLang] = useState(project?.activeTargetLanguage || 'ne');
  const [style, setStyle] = useState<TranslationStyle>(project?.translationStyle || 'natural');
  const [glossary, setGlossary] = useState(project?.glossary || '');
  const [translating, setTranslating] = useState(false);

  if (!project) {
    return <div className="panel-hairline rounded-xl p-8 text-sm text-[#A0A7B4]">Select a project from the library to translate scripts.</div>;
  }

  const currentMap = project.translationsByLang?.[targetLang] || {};

  const handleSegmentEdit = async (segId: string, text: string) => {
    const nextMap = { ...currentMap, [segId]: text };
    const nextSegments = project.segments.map((s) =>
      s.id === segId ? { ...s, translatedText: text } : s
    );
    await onSaveProject(project.id, {
      activeTargetLanguage: targetLang,
      targetLanguages: Array.from(new Set([...project.targetLanguages, targetLang])),
      segments: nextSegments,
      translationsByLang: {
        ...project.translationsByLang,
        [targetLang]: nextMap,
      },
    });
  };

  const handleAiTranslate = async () => {
    setTranslating(true);
    try {
      const res = await studioApi.translateProject(project.id, {
        targetLanguage: targetLang,
        style,
        glossary,
      });
      await onSaveProject(project.id, {
        segments: res.project.segments,
        translationsByLang: res.project.translationsByLang,
        activeTargetLanguage: targetLang,
        targetLanguages: res.project.targetLanguages,
        translationStyle: style,
        glossary,
      });
      onToast(`Translated ${project.segments.length} segments into ${getLanguageByCode(targetLang).name}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Translation failed.', 'error');
    } finally {
      setTranslating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="panel-hairline rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
        <div className="md:col-span-3 space-y-1.5">
          <label htmlFor="ls-lang" className="block text-xs text-[#A0A7B4]">Target language</label>
          <select
            id="ls-lang"
            value={targetLang}
            onChange={(e) => setTargetLang(e.target.value)}
            className="input-studio w-full rounded-lg px-3 py-2 text-sm"
          >
            {STUDIO_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name} ({l.nativeName})
              </option>
            ))}
          </select>
        </div>
        <div className="md:col-span-3 space-y-1.5">
          <label htmlFor="ls-style" className="block text-xs text-[#A0A7B4]">Translation style</label>
          <select
            id="ls-style"
            value={style}
            onChange={(e) => setStyle(e.target.value as TranslationStyle)}
            className="input-studio w-full rounded-lg px-3 py-2 text-sm"
          >
            <option value="natural">Natural Dubbing</option>
            <option value="documentary">Documentary Narration</option>
            <option value="conversational">Conversational</option>
            <option value="formal">Formal</option>
            <option value="informal">Informal</option>
          </select>
        </div>
        <div className="md:col-span-3 space-y-1.5">
          <label htmlFor="ls-glossary" className="block text-xs text-[#A0A7B4]">Terminology / names to preserve</label>
          <input
            id="ls-glossary"
            type="text"
            value={glossary}
            onChange={(e) => setGlossary(e.target.value)}
            placeholder="FOREVER, Annapurna..."
            className="input-studio w-full rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <div className="md:col-span-3">
          <button
            type="button"
            disabled={translating || !geminiConfigured}
            onClick={() => void handleAiTranslate()}
            className="btn-accent w-full py-2.5 rounded-lg text-sm"
          >
            {translating ? 'Translating...' : `Translate to ${getLanguageByCode(targetLang).name}`}
          </button>
        </div>
      </div>

      {!geminiConfigured && (
        <p className="text-xs text-amber-300">
          Automatic translation requires GEMINI_API_KEY in server secrets. You can edit any translation manually below and it saves immediately to SQLite.
        </p>
      )}

      {/* Side-by-Side Translation Editor */}
      <div className="panel-hairline rounded-xl overflow-hidden">
        <div className="grid grid-cols-1 md:grid-cols-2 border-b border-[#252B36] text-xs font-medium text-[#A0A7B4]">
          <div className="px-5 py-3">Original ({getLanguageByCode(project.sourceLanguage).name})</div>
          <div className="px-5 py-3 border-t md:border-t-0 md:border-l border-[#252B36]">
            Translation ({getLanguageByCode(targetLang).name})
          </div>
        </div>
        <div className="divide-y divide-[#1A202B]">
          {project.segments.map((seg) => {
            const val = currentMap[seg.id] ?? (project.activeTargetLanguage === targetLang ? seg.translatedText : '');
            return (
              <div key={seg.id} className="grid grid-cols-1 md:grid-cols-2">
                <div className="p-4 space-y-1.5">
                  <div className="text-xs text-[#6C7484] font-mono tabular-nums">
                    {formatTimecode(seg.startSec)} – {formatTimecode(seg.endSec)} · {seg.speaker}
                  </div>
                  <p className="text-sm text-[#E4E7EC] leading-relaxed">{seg.sourceText}</p>
                </div>
                <div className="p-4 border-t md:border-t-0 md:border-l border-[#1A202B]">
                  <textarea
                    rows={2}
                    aria-label={`Translation for segment ${seg.id}`}
                    defaultValue={val}
                    key={`${targetLang}-${seg.id}-${val}`}
                    onBlur={(e) => {
                      if (e.target.value !== val) {
                        void handleSegmentEdit(seg.id, e.target.value);
                        onToast('Translation saved.', 'success');
                      }
                    }}
                    placeholder={`Enter ${getLanguageByCode(targetLang).name} translation...`}
                    className="input-studio w-full rounded-lg px-3 py-2 text-sm resize-none"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Honest Provider Support Table */}
      <div className="panel-hairline rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-semibold text-white">Configured Language Availability ({STUDIO_LANGUAGES.length} languages)</h3>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-[#A0A7B4]">
          {STUDIO_LANGUAGES.map((l) => (
            <button
              key={l.code}
              type="button"
              onClick={() => setTargetLang(l.code)}
              className={`hover:text-white transition-colors ${l.code === targetLang ? 'text-[#B7F36B] font-semibold' : ''}`}
            >
              {l.name} ({l.fontHint.includes('Devanagari') ? 'Devanagari font ready' : 'Translation + TTS'})
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                           7. TRANSCRIPT EDITOR                             */
/* -------------------------------------------------------------------------- */
export function TranscriptEditorView({
  project,
  geminiConfigured,
  onSaveProject,
  onToast,
}: {
  project: StudioProject | null;
  geminiConfigured: boolean;
  onSaveProject: (id: string, patch: Partial<StudioProject>) => Promise<void>;
  onToast: ToastFn;
}) {
  const [transcribing, setTranscribing] = useState(false);

  if (!project) {
    return <div className="panel-hairline rounded-xl p-8 text-sm text-[#A0A7B4]">Select a project to edit its transcript.</div>;
  }

  const updateSeg = (id: string, patch: Partial<TranscriptSegment>) => {
    const next = project.segments.map((s) => (s.id === id ? { ...s, ...patch } : s));
    void onSaveProject(project.id, { segments: next });
  };

  const addSeg = () => {
    const lastEnd = project.segments.length ? project.segments[project.segments.length - 1].endSec : 0;
    const nextSeg: TranscriptSegment = {
      id: `seg-${Date.now().toString(36)}`,
      startSec: Number(lastEnd.toFixed(1)),
      endSec: Number(Math.min(project.durationSec || lastEnd + 4, lastEnd + 3.5).toFixed(1)),
      speaker: project.speakers[0]?.id || 'Speaker 1',
      sourceText: 'New narration line.',
      translatedText: '',
    };
    void onSaveProject(project.id, { segments: [...project.segments, nextSeg] });
  };

  const runTranscribe = async () => {
    setTranscribing(true);
    try {
      const res = await studioApi.transcribeProject(project.id, 'auto');
      await onSaveProject(project.id, {
        segments: res.project.segments,
        sourceLanguage: res.detectedLanguage,
      });
      onToast(`Transcribed ${res.project.segments.length} timestamped segments.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Transcription failed.', 'error');
    } finally {
      setTranscribing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">{project.name}</h2>
          <p className="text-xs text-[#A0A7B4] font-mono tabular-nums">
            {project.segments.length} segments · {formatTimecode(project.durationSec)} total · Source: {getLanguageByCode(project.sourceLanguage).name}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={transcribing || !geminiConfigured}
            onClick={() => void runTranscribe()}
            className="btn-accent px-4 py-2 rounded-lg text-sm"
          >
            {transcribing ? 'Transcribing...' : 'Auto Transcribe Audio'}
          </button>
          <button
            type="button"
            onClick={addSeg}
            className="px-3.5 py-2 rounded-lg border border-[#252B36] text-sm text-white hover:bg-[#1C2230] flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> Add Segment
          </button>
        </div>
      </div>

      <div className="panel-hairline rounded-xl divide-y divide-[#1A202B]">
        {project.segments.map((seg) => (
          <div key={seg.id} className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
            <div className="lg:col-span-3 flex items-center gap-2">
              <input
                type="number"
                step={0.1}
                aria-label="Start seconds"
                value={seg.startSec}
                onChange={(e) => updateSeg(seg.id, { startSec: Math.max(0, Number(e.target.value)) })}
                className="input-studio w-20 rounded px-2 py-1.5 text-xs font-mono tabular-nums"
              />
              <span className="text-[#6C7484] text-xs">to</span>
              <input
                type="number"
                step={0.1}
                aria-label="End seconds"
                value={seg.endSec}
                onChange={(e) => updateSeg(seg.id, { endSec: Math.max(seg.startSec + 0.2, Number(e.target.value)) })}
                className="input-studio w-20 rounded px-2 py-1.5 text-xs font-mono tabular-nums"
              />
            </div>
            <div className="lg:col-span-2">
              <select
                aria-label="Speaker"
                value={seg.speaker}
                onChange={(e) => updateSeg(seg.id, { speaker: e.target.value })}
                className="input-studio w-full rounded px-2 py-1.5 text-xs"
              >
                {project.speakers.map((sp) => (
                  <option key={sp.id} value={sp.id}>{sp.label}</option>
                ))}
              </select>
            </div>
            <div className="lg:col-span-6">
              <textarea
                rows={2}
                aria-label="Transcript text"
                value={seg.sourceText}
                onChange={(e) => updateSeg(seg.id, { sourceText: e.target.value })}
                className="input-studio w-full rounded-lg px-3 py-1.5 text-sm resize-none"
              />
            </div>
            <div className="lg:col-span-1 flex justify-end">
              <button
                type="button"
                aria-label={`Remove segment ${seg.id}`}
                onClick={() =>
                  void onSaveProject(project.id, {
                    segments: project.segments.filter((s) => s.id !== seg.id),
                  })
                }
                className="p-2 text-[#6C7484] hover:text-red-400"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                              8. VOICE STUDIO                               */
/* -------------------------------------------------------------------------- */
export function VoiceStudioView({
  geminiConfigured,
  onToast,
}: {
  geminiConfigured: boolean;
  onToast: ToastFn;
}) {
  const [filterGender, setFilterGender] = useState<'all' | 'male' | 'female'>('all');
  const [langCode, setLangCode] = useState('ne');
  const [sampleText, setSampleText] = useState('हिमालयमा तपाईंलाई स्वागत छ। FOREVER Translate Studio मार्फत हरेक भाषामा स्पष्ट आवाज सुन्नुहोस्।');
  const [speed, setSpeed] = useState(1.0);
  const [volume, setVolume] = useState(1.0);
  const [pauseMs, setPauseMs] = useState(180);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [lastVoiceName, setLastVoiceName] = useState('');

  const voices = STUDIO_VOICES.filter((v) => filterGender === 'all' || v.gender === filterGender);

  const handlePreview = async (voiceId: string) => {
    setLoadingId(voiceId);
    try {
      const res = await studioApi.previewVoice({
        text: sampleText,
        voiceId,
        languageCode: langCode,
      });
      setPreviewAudioUrl(`data:${res.mimeType};base64,${res.audioBase64}`);
      setLastVoiceName(`${res.voiceName} · ${res.languageName}`);
      onToast(`Generated live neural sample for ${res.voiceName}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Preview synthesis failed.', 'error');
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="panel-hairline rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-4 space-y-1.5">
            <label htmlFor="vs-lang" className="block text-xs text-[#A0A7B4]">Preview language</label>
            <select
              id="vs-lang"
              value={langCode}
              onChange={(e) => {
                const code = e.target.value;
                setLangCode(code);
                if (code === 'en') setSampleText('Welcome to FOREVER Translate Studio. Clear, natural narration in every language.');
                else if (code === 'ne') setSampleText('हिमालयमा तपाईंलाई स्वागत छ। FOREVER Translate Studio मार्फत हरेक भाषामा स्पष्ट आवाज सुन्नुहोस्।');
                else if (code === 'hi') setSampleText('FOREVER Translate Studio में आपका स्वागत है। हर भाषा में प्राकृतिक और स्पष्ट आवाज़।');
                else if (code === 'ja') setSampleText('FOREVER Translate Studioへようこそ。あらゆる言語で自然なナレーションを実現します。');
              }}
              className="input-studio w-full rounded-lg px-3 py-2 text-sm"
            >
              {STUDIO_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>{l.name} ({l.nativeName})</option>
              ))}
            </select>
          </div>
          <div className="md:col-span-8 space-y-1.5">
            <label htmlFor="vs-text" className="block text-xs text-[#A0A7B4]">Sample script</label>
            <input
              id="vs-text"
              type="text"
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
              className="input-studio w-full rounded-lg px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
          <label className="space-y-1 text-xs text-[#A0A7B4]">
            <span>Speaking speed: <strong className="text-white font-mono">{speed.toFixed(2)}×</strong></span>
            <input type="range" min={0.8} max={1.3} step={0.05} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="w-full accent-[#B7F36B]" />
          </label>
          <label className="space-y-1 text-xs text-[#A0A7B4]">
            <span>Volume: <strong className="text-white font-mono">{Math.round(volume * 100)}%</strong></span>
            <input type="range" min={0.2} max={1.5} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="w-full accent-[#B7F36B]" />
          </label>
          <label className="space-y-1 text-xs text-[#A0A7B4]">
            <span>Pause duration: <strong className="text-white font-mono">{pauseMs} ms</strong></span>
            <input type="range" min={50} max={800} step={25} value={pauseMs} onChange={(e) => setPauseMs(Number(e.target.value))} className="w-full accent-[#B7F36B]" />
          </label>
        </div>

        {previewAudioUrl && (
          <div className="pt-3 border-t border-[#1A202B] flex flex-wrap items-center gap-4">
            <span className="text-xs text-[#B7F36B] font-medium">{lastVoiceName}</span>
            <audio src={previewAudioUrl} controls autoPlay className="h-9 flex-1 min-w-[220px]" />
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        {(['all', 'female', 'male'] as const).map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setFilterGender(g)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors ${
              filterGender === g ? 'bg-[#B7F36B] text-[#080A0F]' : 'bg-[#11151D] border border-[#252B36] text-[#A0A7B4] hover:text-white'
            }`}
          >
            {g === 'all' ? 'All Voices' : `${g} Voices`}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {voices.map((voice) => (
          <div key={voice.id} className="panel-hairline rounded-xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-base font-semibold text-white">{voice.name}</h3>
                <span className="text-xs text-[#A0A7B4]">{voice.locality}</span>
              </div>
              <p className="text-xs text-[#B7F36B] font-medium">
                {voice.gender} · {voice.narrationType} · {voice.accent}
              </p>
              <p className="text-xs text-[#A0A7B4] leading-relaxed">{voice.description}</p>
            </div>
            <button
              type="button"
              disabled={loadingId === voice.id || voice.locality === 'Local Companion' || !geminiConfigured}
              onClick={() => void handlePreview(voice.id)}
              className="w-full py-2 rounded-lg border border-[#252B36] text-xs font-medium text-white hover:border-[#B7F36B] hover:text-[#B7F36B] disabled:opacity-45 flex items-center justify-center gap-1.5"
            >
              <Volume2 className="w-3.5 h-3.5" />
              {voice.locality === 'Local Companion'
                ? 'Requires Windows Local Setup'
                : loadingId === voice.id
                  ? 'Synthesizing...'
                  : 'Preview Neural Voice'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                           9. MULTI-SPEAKER EDITOR                          */
/* -------------------------------------------------------------------------- */
export function MultiSpeakerView({
  project,
  geminiConfigured,
  onSaveProject,
  onToast,
}: {
  project: StudioProject | null;
  geminiConfigured: boolean;
  onSaveProject: (id: string, patch: Partial<StudioProject>) => Promise<void>;
  onToast: ToastFn;
}) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!project) {
    return <div className="panel-hairline rounded-xl p-8 text-sm text-[#A0A7B4]">Select a project to configure speaker voices.</div>;
  }

  const updateSpeaker = (id: string, patch: Partial<SpeakerProfile>) => {
    const next = project.speakers.map((s) => (s.id === id ? { ...s, ...patch } : s));
    void onSaveProject(project.id, { speakers: next });
  };

  const addSpeaker = () => {
    const nextIdx = project.speakers.length + 1;
    const sp: SpeakerProfile = {
      id: `Speaker ${nextIdx}`,
      label: `Speaker ${nextIdx}`,
      gender: nextIdx % 2 === 0 ? 'female' : 'male',
      voiceId: nextIdx % 2 === 0 ? 'kore-documentary' : 'charon-narrator',
      style: 'Natural conversational voice',
    };
    void onSaveProject(project.id, { speakers: [...project.speakers, sp] });
  };

  const testDialogue = async () => {
    const turns = project.segments.slice(0, 3).map((seg) => {
      const sp = project.speakers.find((s) => s.id === seg.speaker) || project.speakers[0];
      return {
        speaker: sp.label.split(' ')[0] || 'Speaker',
        text: seg.sourceText,
        voiceId: sp.voiceId,
        style: sp.style,
      };
    });
    setBusy(true);
    try {
      const res = await studioApi.previewMultiVoice(turns);
      setPreviewUrl(`data:${res.mimeType};base64,${res.audioBase64}`);
      onToast('Synthesized multi-speaker dialogue preview.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Multi-speaker preview failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">Speaker Voice Assignment — {project.name}</h2>
          <p className="text-xs text-[#A0A7B4]">
            Manual speaker identity mapping preserves voice consistency across translated scenes. Automatic diarization runs locally when pyannote is installed in the Windows companion.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={addSpeaker} className="px-3.5 py-2 rounded-lg border border-[#252B36] text-xs font-medium text-white hover:bg-[#1C2230]">
            Add Speaker
          </button>
          <button
            type="button"
            disabled={busy || !geminiConfigured}
            onClick={() => void testDialogue()}
            className="btn-accent px-4 py-2 rounded-lg text-xs"
          >
            {busy ? 'Synthesizing...' : 'Preview Dialogue'}
          </button>
        </div>
      </div>

      {previewUrl && (
        <div className="panel-hairline rounded-xl p-4 flex items-center gap-3">
          <span className="text-xs text-[#B7F36B]">Multi-speaker preview</span>
          <audio src={previewUrl} controls autoPlay className="h-9 flex-1" />
        </div>
      )}

      <div className="panel-hairline rounded-xl divide-y divide-[#1A202B]">
        {project.speakers.map((sp) => (
          <div key={sp.id} className="p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
            <div className="md:col-span-3">
              <input
                type="text"
                value={sp.label}
                onChange={(e) => updateSpeaker(sp.id, { label: e.target.value })}
                className="input-studio w-full rounded px-3 py-2 text-sm"
              />
            </div>
            <div className="md:col-span-2">
              <select
                value={sp.gender}
                onChange={(e) => updateSpeaker(sp.id, { gender: e.target.value as SpeakerProfile['gender'] })}
                className="input-studio w-full rounded px-3 py-2 text-sm"
              >
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="neutral">Neutral</option>
              </select>
            </div>
            <div className="md:col-span-3">
              <select
                value={sp.voiceId}
                onChange={(e) => updateSpeaker(sp.id, { voiceId: e.target.value })}
                className="input-studio w-full rounded px-3 py-2 text-sm"
              >
                {STUDIO_VOICES.filter((v) => v.locality === 'Online Neural').map((v) => (
                  <option key={v.id} value={v.id}>{v.name} ({v.gender})</option>
                ))}
              </select>
            </div>
            <div className="md:col-span-4">
              <input
                type="text"
                value={sp.style}
                onChange={(e) => updateSpeaker(sp.id, { style: e.target.value })}
                placeholder="Narration direction..."
                className="input-studio w-full rounded px-3 py-2 text-sm"
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
