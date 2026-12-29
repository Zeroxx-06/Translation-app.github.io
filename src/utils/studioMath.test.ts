import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateWatermarkGeometry,
  expandBatchMatrix,
  formatAssTime,
  formatBytes,
  formatSrtTime,
  formatVttTime,
  generateAss,
  generateSrt,
  generateVtt,
  isSupportedLogoExt,
  isSupportedVideoExt,
  planAudioSynchronization,
  resolveOutputDimensions,
  sanitizeFilename,
} from './studioMath';
import type { SubtitleStyle } from '../types/studio';

test('watermark places logo 144px from top and right on 1920x1080 reference canvas', () => {
  const geo = calculateWatermarkGeometry({
    frameWidth: 1920,
    frameHeight: 1080,
    logoNaturalWidth: 1600,
    logoNaturalHeight: 400, // 4:1 aspect ratio
    widthPercent: 6,
    marginInchesRef: 1.5,
  });

  assert.equal(geo.referenceInsetPx, 144);
  assert.equal(geo.insetTopPx, 144);
  assert.equal(geo.insetRightPx, 144);
  assert.equal(geo.logoWidthPx, 115); // 6% of 1920 = 115.2 -> 115
  assert.equal(geo.logoHeightPx, 29); // 115 / 4 = 28.75 -> 29 (preserves aspect ratio)
  assert.equal(geo.xPx, 1920 - 144 - 115);
  assert.equal(geo.yPx, 144);
});

test('watermark scales proportionally for 4K, 1080p, 9:16 vertical, and 1:1 square', () => {
  const geo4k = calculateWatermarkGeometry({
    frameWidth: 3840,
    frameHeight: 2160,
    logoNaturalWidth: 1000,
    logoNaturalHeight: 500,
    widthPercent: 45, // must clamp to max 35%
    marginInchesRef: 1.5,
  });
  assert.equal(geo4k.widthPercentClamped, 35);
  assert.equal(geo4k.insetTopPx, 288);
  assert.equal(geo4k.insetRightPx, 288);
  assert.equal(geo4k.logoWidthPx, Math.round(3840 * 0.35));
  assert.equal(geo4k.logoHeightPx, Math.round(geo4k.logoWidthPx / 2));

  const geoVertical = calculateWatermarkGeometry({
    frameWidth: 1080,
    frameHeight: 1920,
    logoNaturalWidth: 1000,
    logoNaturalHeight: 500,
    widthPercent: 6,
    marginInchesRef: 1.5,
  });
  assert.ok(geoVertical.insetTopPx < 144 && geoVertical.insetTopPx > 0);
  assert.ok(geoVertical.xPx + geoVertical.logoWidthPx <= 1080);

  const geoSquare = calculateWatermarkGeometry({
    frameWidth: 1080,
    frameHeight: 1080,
    logoNaturalWidth: 800,
    logoNaturalHeight: 400,
  });
  assert.equal(geoSquare.insetTopPx, 81); // 144 * (1080 / 1920) = 81
  assert.equal(geoSquare.insetRightPx, 81);
});

test('subtitle generators output valid SRT, VTT, and ASS cues with Nepali text', () => {
  const segs = [
    {
      id: '1',
      startSec: 0.5,
      endSec: 4.25,
      speaker: 'Speaker 1',
      sourceText: 'Welcome to the Himalayas.',
      translatedText: 'हिमालयमा तपाईंलाई स्वागत छ।',
    },
  ];
  const style: SubtitleStyle = {
    fontFamily: 'Noto Sans Devanagari',
    fontSize: 44,
    textColor: '#FFFFFF',
    outlineColor: '#000000',
    outlineWidth: 2,
    shadow: 1,
    backgroundOpacity: 0.4,
    position: 'bottom',
    alignment: 'center',
  };

  assert.equal(formatSrtTime(3661.25), '01:01:01,250');
  assert.equal(formatVttTime(3661.25), '01:01:01.250');
  assert.equal(formatAssTime(61.5), '0:01:01.50');

  const srt = generateSrt(segs, true);
  assert.match(srt, /00:00:00,500 --> 00:00:04,250/);
  assert.match(srt, /हिमालयमा तपाईंलाई स्वागत छ।/);

  const vtt = generateVtt(segs, true);
  assert.ok(vtt.startsWith('WEBVTT'));
  assert.match(vtt, /00:00:00\.500 --> 00:00:04\.250/);

  const ass = generateAss(segs, style, 1920, 1080);
  assert.match(ass, /PlayResX: 1920/);
  assert.match(ass, /Dialogue: 0,0:00:00\.50,0:00:04\.25,Default,Speaker 1/);
});

test('audio sync planner applies modest tempo without extreme acceleration or overlap', () => {
  const plan = planAudioSynchronization(
    [
      { id: 'a', startSec: 0, endSec: 4, audioDurationSec: 5.0 },
      { id: 'b', startSec: 4.1, endSec: 8, audioDurationSec: 3.8 },
    ],
    10
  );
  assert.equal(plan.length, 2);
  assert.ok(plan[0].tempo > 1 && plan[0].tempo <= 1.28);
  assert.ok(plan[1].startSec >= plan[0].startSec + plan[0].effectiveDurationSec);
});

test('batch matrix expansion deduplicates video-language pairs', () => {
  const pairs = expandBatchMatrix(['p1', 'p2'], ['ne', 'hi', 'ne']);
  assert.equal(pairs.length, 4);
  assert.deepEqual(pairs[0], { projectId: 'p1', targetLanguage: 'ne' });
});

test('output dimensions preserve aspect ratio and remain even for H.264', () => {
  const dims1080 = resolveOutputDimensions(1280, 720, '1080p');
  assert.deepEqual(dims1080, { width: 1920, height: 1080 });

  const dimsVert = resolveOutputDimensions(720, 1280, '1080p');
  assert.deepEqual(dimsVert, { width: 1080, height: 1920 });

  const dimsOdd = resolveOutputDimensions(1279, 719, 'source');
  assert.equal(dimsOdd.width % 2, 0);
  assert.equal(dimsOdd.height % 2, 0);
});

test('file extension validators and filename sanitizer behave safely', () => {
  assert.equal(isSupportedVideoExt('clip.MP4'), true);
  assert.equal(isSupportedVideoExt('doc.pdf'), false);
  assert.equal(isSupportedLogoExt('forever.svg'), true);
  assert.equal(isSupportedLogoExt('brand.webp'), true);
  assert.equal(isSupportedLogoExt('script.exe'), false);
  assert.equal(sanitizeFilename('../../evil clip?.mp4'), 'evil_clip_.mp4');
  assert.equal(formatBytes(1536), '1.5 KB');
});

test('watermark supports bottom-left, center, custom XY, and independent margins', () => {
  const bl = calculateWatermarkGeometry({
    frameWidth: 1920,
    frameHeight: 1080,
    logoNaturalWidth: 1000,
    logoNaturalHeight: 500,
    widthPercent: 6,
    positionPreset: 'bottom-left',
    marginBottomInches: 1.0,
    marginLeftInches: 2.0,
  });
  assert.equal(bl.insetLeftPx, 192);
  assert.equal(bl.insetBottomPx, 96);
  assert.equal(bl.xPx, 192);
  assert.equal(bl.yPx, 1080 - 96 - bl.logoHeightPx);

  const center = calculateWatermarkGeometry({
    frameWidth: 1280,
    frameHeight: 720,
    logoNaturalWidth: 800,
    logoNaturalHeight: 400,
    widthPercent: 10,
    positionPreset: 'center',
  });
  assert.equal(center.xPx, Math.round((1280 - center.logoWidthPx) / 2));
  assert.equal(center.yPx, Math.round((720 - center.logoHeightPx) / 2));
});

