@echo off
title FOREVER Translate Studio
echo ============================================
echo   FOREVER Translate Studio
echo   One Video. Every Language. Forever.
echo ============================================
echo.

where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Node.js 22+ is required. Install from https://nodejs.org
  pause
  exit /b 1
)

where ffmpeg >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [WARN] FFmpeg not found in PATH. Install via: winget install Gyan.FFmpeg
)

if not exist node_modules (
  echo Installing dependencies...
  call npm install
)

echo Starting FOREVER Translate Studio on http://localhost:3000 ...
start "" http://localhost:3000
call npm run dev
pause
