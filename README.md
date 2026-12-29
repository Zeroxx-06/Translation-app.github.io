# FOREVER Translate Studio

**One Video. Every Language. Forever.**

Private, subscription-free AI-powered multilingual video translation, realistic neural voice dubbing, subtitle studio, exact top-right brand watermarking, and FFmpeg MP4 export platform.

## Key Capabilities

- **Full-Stack Express + SQLite Backend**: Persistent local storage (`node:sqlite`) for projects, transcripts, translations, background processing queue, history, settings, and exported MP4 metadata.
- **Real FFmpeg & FFprobe Engine**: Media inspection, audio extraction, multi-segment narration assembly with `atempo` sync, original audio preservation & `sidechaincompress` ducking, `loudnorm` mastering, Devanagari/Arabic/CJK/Latin ASS subtitle burn-in, H.264/AAC MP4 export, and post-render FFprobe verification.
- **Exact Top-Right Watermark Math**: Default 1.5-inch inset from the top and right edges on a `1920×1080` reference canvas at `96 PPI` (`144px`), proportionally scaled across 16:9, 9:16, 1:1, 4:3, 720p, 1080p, and 4K while preserving original logo aspect ratio.
- **Server-Side Gemini AI Integration**:
  - `gemini-3.5-transcribe` for audio transcription
  - `gemini-helium` for structured multilingual translation (33 studio languages)
  - `gemini-3.8-flash-lite-tts` & `gemini-3.8-flash-tts` for natural single- and multi-speaker neural voices
- **Windows Companion Launcher & Docs**: Includes `run_windows.bat`, `requirements.txt`, `INSTALLATION.md`, `WINDOWS_SETUP.md`, `USER_GUIDE.md`, `ARCHITECTURE.md`, and `TROUBLESHOOTING.md`.

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.
