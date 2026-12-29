import test from 'node:test';
import assert from 'node:assert/strict';
import { removeLogoBackgroundRgba } from './logoProcessor';

test('removeLogoBackgroundRgba strips two-tone checkerboard while keeping inner white logo intact', () => {
  const w = 40;
  const h = 40;
  const img = new Uint8Array(w * h * 4);

  // Fill with alternating neutral gray/light checkerboard (#888888 and #D8D8D8)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tile = (Math.floor(x / 4) + Math.floor(y / 4)) % 2;
      const v = tile === 0 ? 136 : 216;
      const i = (y * w + x) * 4;
      img[i] = v;
      img[i + 1] = v;
      img[i + 2] = v;
      img[i + 3] = 255;
    }
  }

  // Draw a black-outlined logo box with solid white text inside (10..29, 10..29)
  for (let y = 10; y < 30; y++) {
    for (let x = 10; x < 30; x++) {
      const i = (y * w + x) * 4;
      const isOutline = x < 12 || x >= 28 || y < 12 || y >= 28;
      if (isOutline) {
        img[i] = 0; img[i + 1] = 0; img[i + 2] = 0; img[i + 3] = 255;
      } else {
        // Pure white interior letter region
        img[i] = 255; img[i + 1] = 255; img[i + 2] = 255; img[i + 3] = 255;
      }
    }
  }

  const res = removeLogoBackgroundRgba(img, w, h, { tolerance: 30, trimPadding: false });
  assert.equal(res.detectedCheckerboard, true);
  assert.ok(res.removedPixels > 500);
  // Corner checkerboard pixel must be fully transparent
  assert.equal(res.rgba[3], 0);
  // Interior pure white pixel inside black outline MUST remain opaque
  const centerAlpha = res.rgba[(20 * w + 20) * 4 + 3];
  assert.equal(centerAlpha, 255);
});

test('removeLogoBackgroundRgba strips solid white background and trims padding', () => {
  const w = 50;
  const h = 50;
  const img = new Uint8Array(w * h * 4);
  img.fill(255); // solid white background

  // Red emblem centered at 15..34
  for (let y = 15; y < 35; y++) {
    for (let x = 15; x < 35; x++) {
      const i = (y * w + x) * 4;
      img[i] = 220; img[i + 1] = 30; img[i + 2] = 40; img[i + 3] = 255;
    }
  }

  const res = removeLogoBackgroundRgba(img, w, h, { tolerance: 25, trimPadding: true });
  assert.ok(res.width < 50 && res.width >= 20);
  assert.ok(res.height < 50 && res.height >= 20);
  // Center of trimmed logo stays red & opaque
  const cx = Math.floor(res.width / 2);
  const cy = Math.floor(res.height / 2);
  const ci = (cy * res.width + cx) * 4;
  assert.equal(res.rgba[ci + 3], 255);
  assert.ok(res.rgba[ci] > 180);
});
