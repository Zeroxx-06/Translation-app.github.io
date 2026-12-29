import fs from 'node:fs';
import { GoogleGenAI } from '@google/genai';
import { getLanguageByCode } from '../src/data/catalog.ts';
import type { TranscriptSegment, TranslationStyle } from '../src/types/studio.ts';

function getApiKey(): string | undefined {
  const key = process.env.GEMINI_API_KEY;
  if (!key || key === 'MY_GEMINI_API_KEY') return undefined;
  return key;
}

export function isGeminiConfigured(): boolean {
  return Boolean(getApiKey());
}

// Shared text/multimodal client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for gemini-3.5-transcribe, gemini-3.8-flash-lite-tts, gemini-3.8-flash-tts
export const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

export function assertGeminiKey(): void {
  if (!isGeminiConfigured()) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment. Configure it in Settings > Secrets (or .env on Windows) to enable AI transcription, translation, and neural voice generation.');
  }
}

export async function transcribeAudioFile(
  audioFilePath: string,
  mimeType = 'audio/wav',
  hintLanguage = 'auto'
): Promise<{ detectedLanguage: string; fullText: string }> {
  assertGeminiKey();
  const bytes = fs.readFileSync(audioFilePath);
  const base64Audio = bytes.toString('base64');

  const prompt =
    hintLanguage && hintLanguage !== 'auto'
      ? `Transcribe this spoken audio accurately in ${getLanguageByCode(hintLanguage).name}. Preserve punctuation, names, and natural sentence boundaries.`
      : 'Detect the spoken language and transcribe this audio accurately. Preserve punctuation, names, numbers, and natural sentence boundaries.';

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      {
        type: 'audio',
        data: base64Audio,
        mime_type: mimeType,
      },
      {
        type: 'text',
        text: prompt,
      },
    ],
    store: false,
  });

  const fullText = (interaction.output_text || '').trim();
  if (!fullText) {
    throw new Error('Speech recognition returned an empty transcript. Verify the video contains audible speech.');
  }

  let detectedLanguage = hintLanguage !== 'auto' ? hintLanguage : 'en';
  if (hintLanguage === 'auto') {
    try {
      const langCheck = await ai.interactions.create({
        model: 'gemini-helium',
        input: `Return only the 2-letter ISO 639-1 language code (e.g. en, ne, hi, ja, es, fr, de, ar) for this text:\n\n${fullText.slice(0, 400)}`,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });
      const code = (langCheck.output_text || '').trim().toLowerCase().slice(0, 2);
      if (/^[a-z]{2}$/.test(code)) {
        detectedLanguage = code;
      }
    } catch {
      detectedLanguage = 'en';
    }
  }

  return { detectedLanguage, fullText };
}

export async function translateSegments(params: {
  segments: TranscriptSegment[];
  sourceLanguage: string;
  targetLanguage: string;
  style: TranslationStyle;
  glossary?: string;
}): Promise<Record<string, string>> {
  assertGeminiKey();
  const sourceLang = getLanguageByCode(params.sourceLanguage);
  const targetLang = getLanguageByCode(params.targetLanguage);

  const payload = params.segments.map((s) => ({
    id: s.id,
    speaker: s.speaker,
    durationSec: Number((s.endSec - s.startSec).toFixed(2)),
    text: s.sourceText,
  }));

  const styleGuide: Record<TranslationStyle, string> = {
    natural: 'Natural, idiomatic, spoken dubbing tone that preserves meaning and fits roughly the original speaking duration.',
    formal: 'Polished, respectful, formal broadcast tone.',
    informal: 'Warm, relaxed, everyday conversational speech.',
    documentary: 'Cinematic, composed documentary narration.',
    conversational: 'Expressive, natural dialogue suitable for multi-speaker dubbing.',
  };

  const systemInstruction = [
    `You are a senior multilingual dubbing translator for FOREVER Translate Studio.`,
    `Translate every segment from ${sourceLang.name} to ${targetLang.name} (${targetLang.nativeName}).`,
    `Style: ${styleGuide[params.style] || styleGuide.natural}`,
    `Rules: Preserve meaning, context, proper names, numbers, and technical terminology. Keep phrasing concise enough for natural lip/audio timing alignment.`,
    params.glossary?.trim() ? `Preserve these terms/names accurately: ${params.glossary.trim()}` : '',
    `Return JSON strictly matching the schema.`,
  ]
    .filter(Boolean)
    .join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: JSON.stringify(payload),
    system_instruction: systemInstruction,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          translations: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                translatedText: { type: 'string' },
              },
              required: ['id', 'translatedText'],
            },
          },
        },
        required: ['translations'],
      },
    },
  });

  const rawJson = (interaction.output_text || '').trim();
  if (!rawJson) {
    throw new Error('Translation provider returned an empty response.');
  }

  const parsed = JSON.parse(rawJson) as { translations: Array<{ id: string; translatedText: string }> };
  const result: Record<string, string> = {};
  for (const item of parsed.translations || []) {
    if (item.id && typeof item.translatedText === 'string') {
      result[item.id] = item.translatedText.trim();
    }
  }
  return result;
}

export async function generateSpeechWav(params: {
  text: string;
  voice: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
  languageBcp47: string;
  stylePrompt?: string;
}): Promise<Buffer> {
  assertGeminiKey();
  const cleanText = params.text.trim();
  if (!cleanText) {
    throw new Error('Cannot synthesize empty text.');
  }

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.8-flash-lite-tts',
    input: [
      {
        type: 'text',
        text: cleanText,
        annotations: [
          {
            type: 'speech_metadata',
            style: params.stylePrompt || 'Natural, clear studio narration with authentic pronunciation and calm pacing.',
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language: params.languageBcp47 || 'en-US',
          voice: params.voice || 'Kore',
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('Neural TTS returned no audio data.');
  }
  // Unary default from Gemini 3.8 TTS is a complete 24kHz mono 16-bit WAV file.
  return Buffer.from(audio.data, 'base64');
}

export async function generateMultiSpeakerWav(params: {
  turns: Array<{ speaker: string; text: string; voice: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr'; style?: string }>;
}): Promise<Buffer> {
  assertGeminiKey();
  if (params.turns.length === 0) {
    throw new Error('No dialogue turns supplied.');
  }

  const uniqueSpeakers = new Map<string, 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr'>();
  for (const t of params.turns) {
    if (!uniqueSpeakers.has(t.speaker)) {
      uniqueSpeakers.set(t.speaker, t.voice);
    }
  }

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.8-flash-tts',
    input: params.turns.map((t) => ({
      type: 'text' as const,
      text: `${t.speaker}: ${t.text}`,
      annotations: [
        {
          type: 'speech_metadata' as const,
          speaker: t.speaker,
          style: t.style || 'Natural conversational dialogue',
        },
      ],
    })),
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: {
        speakers: Array.from(uniqueSpeakers.entries()).map(([speaker, voice]) => ({
          speaker,
          voice,
        })),
      },
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('Multi-speaker neural TTS returned no audio data.');
  }
  return Buffer.from(audio.data, 'base64');
}

export function splitTranscriptIntoTimedSegments(fullText: string, totalDurationSec: number): TranscriptSegment[] {
  const sentences = fullText
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (sentences.length === 0) {
    return [
      {
        id: 'seg-1',
        startSec: 0.2,
        endSec: Math.max(1, totalDurationSec - 0.2),
        speaker: 'Speaker 1',
        sourceText: fullText.trim(),
        translatedText: '',
      },
    ];
  }

  const usable = Math.max(1, totalDurationSec - 0.6);
  const totalChars = sentences.reduce((acc, s) => acc + Math.max(6, s.length), 0);
  let cursor = 0.3;

  return sentences.map((text, idx) => {
    const share = (Math.max(6, text.length) / totalChars) * usable;
    const startSec = Number(cursor.toFixed(2));
    const endSec = Number(Math.min(totalDurationSec - 0.1, cursor + Math.max(0.8, share - 0.15)).toFixed(2));
    cursor += share;
    return {
      id: `seg-${idx + 1}`,
      startSec,
      endSec: Math.max(startSec + 0.5, endSec),
      speaker: 'Speaker 1',
      sourceText: text,
      translatedText: '',
    };
  });
}
