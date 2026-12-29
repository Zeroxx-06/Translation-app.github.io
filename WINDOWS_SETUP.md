# Windows Setup Guide — FOREVER Translate Studio

## 1. Prerequisites

- **Node.js 22 LTS or newer** (includes native `node:sqlite`)
- **FFmpeg & FFprobe** added to your Windows `PATH` (`winget install Gyan.FFmpeg`)
- **Python 3.11+** (optional, only if adding local offline Faster-Whisper / Piper TTS models)

## 2. Configure Environment

Copy `.env.example` to `.env` and set your `GEMINI_API_KEY` if using online Gemini AI transcription, translation, and neural voices.

## 3. Launch

Double-click `run_windows.bat` or run:

```powershell
npm install
npm run dev
```

Visit `http://localhost:3000` in your browser.
