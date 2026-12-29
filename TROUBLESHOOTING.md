# Troubleshooting — FOREVER Translate Studio

- **FFmpeg or FFprobe missing**: Install via `winget install Gyan.FFmpeg` (Windows) or `sudo apt-get install ffmpeg` (Linux), then restart the terminal so `PATH` refreshes.
- **AI features report missing `GEMINI_API_KEY`**: Set `GEMINI_API_KEY` in **Settings > Secrets** (AI Studio) or your local `.env` file on Windows, then restart the server. You can still import videos, edit transcripts/translations manually, preview watermarks, and run FFmpeg subtitle + watermark MP4 exports without a key.
- **Subtitle font boxes for Nepali/Hindi**: Ensure `Noto Sans Devanagari` is installed and selected in **Subtitle Studio**.
- **Watermark appears opaque/checkerboard**: Confirm your uploaded logo is a true RGBA PNG with an alpha channel (not a baked-in checkerboard RGB24 image) or an SVG.
- **Failed batch job**: Use the **Retry** button in **Batch Translation**—failed jobs never delete or overwrite your original source video or project data.
