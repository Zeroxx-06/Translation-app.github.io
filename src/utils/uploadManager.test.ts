import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHUNK_SIZE_BYTES,
  computeUploadProgressMetrics,
  formatEta,
  formatSpeed,
  getMediaFormatLabel,
  isSupportedMediaFile,
} from './uploadManager';

test('uploadManager enforces 8MB chunk size and media format checks', () => {
  assert.equal(CHUNK_SIZE_BYTES, 8 * 1024 * 1024);
  assert.equal(isSupportedMediaFile('Documentary_4K.mov'), true);
  assert.equal(isSupportedMediaFile('clip.MKV'), true);
  assert.equal(isSupportedMediaFile('notes.txt'), false);
  assert.equal(getMediaFormatLabel('clip_test.webm'), 'WEBM');
});

test('computeUploadProgressMetrics returns real byte percentages, speed, and ETA', () => {
  const res = computeUploadProgressMetrics({
    uploadedBytes: 58 * 1024 * 1024,
    totalBytes: 85 * 1024 * 1024,
    elapsedMs: 4000,
  });
  assert.equal(res.percent, 68);
  assert.ok(res.speedBytesPerSec > 10 * 1024 * 1024);
  assert.ok(res.etaSeconds !== null && res.etaSeconds > 0);
  assert.equal(formatSpeed(10 * 1024 * 1024), '10.0 MB/s');
  assert.equal(formatEta(65), '1m 5s left');
});
