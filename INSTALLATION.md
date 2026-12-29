# Installation Guide — FOREVER Translate Studio

1. **Install Node.js 22+**: Required for Vite, Express, TypeScript (`tsx`), and native `node:sqlite`.
2. **Install FFmpeg & FFprobe**:
   - Windows: `winget install Gyan.FFmpeg`
   - macOS: `brew install ffmpeg`
   - Ubuntu/Debian: `sudo apt-get install -y ffmpeg`
3. **Verify FFmpeg Filters**: Confirm `ass`, `overlay`, `atempo`, `sidechaincompress`, and `loudnorm` are available via `ffmpeg -filters`.
4. **Install App Packages**: Run `npm install` in the project folder.
5. **Configure Environment**: Copy `.env.example` to `.env` and add your `GEMINI_API_KEY` for server-side transcription, translation, and neural voice synthesis.
6. **Start**: Run `npm run dev` and open `http://localhost:3000`.
