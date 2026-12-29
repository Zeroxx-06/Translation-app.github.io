import fs from 'node:fs';
import { spawn } from 'node:child_process';

interface RgbCluster {
  r: number;
  g: number;
  b: number;
  count: number;
}

function colorDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function colorSaturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max - min;
}

/**
 * Pure RGBA pixel-buffer automatic background remover.
 * - Detects single solid border backgrounds (white, black, green-screen, gray, etc.)
 * - Detects two-tone neutral checkerboard backgrounds baked into opaque RGB/PNG images
 * - Uses edge-seeded BFS flood fill so interior white text/details stay 100% intact
 * - Optionally cleans neutral checkerboard pixels trapped in outer edge anti-aliasing
 * - Soft-feathers edge pixels and auto-crops excess transparent padding
 */
export function removeLogoBackgroundRgba(
  inputRgba: Uint8Array,
  width: number,
  height: number,
  options?: { tolerance?: number; trimPadding?: boolean }
): { rgba: Uint8Array; width: number; height: number; removedPixels: number; detectedCheckerboard: boolean } {
  const tolerance = Math.min(85, Math.max(5, options?.tolerance ?? 30));
  const rgba = new Uint8Array(inputRgba);
  const totalPixels = width * height;

  // 1. Check if image already has substantial transparency (>10% transparent border pixels)
  let transparentBorder = 0;
  let borderTotal = 0;
  const sampleStep = Math.max(1, Math.floor(Math.min(width, height) / 80));

  const clusters: RgbCluster[] = [];
  const addSample = (r: number, g: number, b: number, a: number) => {
    borderTotal += 1;
    if (a < 40) {
      transparentBorder += 1;
      return;
    }
    for (const c of clusters) {
      if (colorDist(r, g, b, c.r, c.g, c.b) < 18) {
        c.r = Math.round((c.r * c.count + r) / (c.count + 1));
        c.g = Math.round((c.g * c.count + g) / (c.count + 1));
        c.b = Math.round((c.b * c.count + b) / (c.count + 1));
        c.count += 1;
        return;
      }
    }
    if (clusters.length < 24) {
      clusters.push({ r, g, b, count: 1 });
    }
  };

  for (let x = 0; x < width; x += sampleStep) {
    const topIdx = x * 4;
    const botIdx = ((height - 1) * width + x) * 4;
    addSample(rgba[topIdx], rgba[topIdx + 1], rgba[topIdx + 2], rgba[topIdx + 3]);
    addSample(rgba[botIdx], rgba[botIdx + 1], rgba[botIdx + 2], rgba[botIdx + 3]);
  }
  for (let y = 0; y < height; y += sampleStep) {
    const leftIdx = y * width * 4;
    const rightIdx = (y * width + (width - 1)) * 4;
    addSample(rgba[leftIdx], rgba[leftIdx + 1], rgba[leftIdx + 2], rgba[leftIdx + 3]);
    addSample(rgba[rightIdx], rgba[rightIdx + 1], rgba[rightIdx + 2], rgba[rightIdx + 3]);
  }

  let removedPixels = 0;
  let detectedCheckerboard = false;

  if (transparentBorder / Math.max(1, borderTotal) < 0.7) {
    clusters.sort((a, b) => b.count - a.count);
    const topBg = clusters.slice(0, 2);

    // Detect two-tone neutral gray/white checkerboard pattern along border
    const neutralTop = clusters.filter((c) => colorSaturation(c.r, c.g, c.b) <= 28 && (c.r + c.g + c.b) / 3 >= 95);
    if (neutralTop.length >= 2) {
      const lums = neutralTop.map((c) => (c.r + c.g + c.b) / 3);
      const minLum = Math.min(...lums);
      const maxLum = Math.max(...lums);
      if (maxLum - minLum >= 20 && neutralTop[0].count + neutralTop[1].count >= borderTotal * 0.25) {
        detectedCheckerboard = true;
      }
    }

    const bgMinLum = detectedCheckerboard
      ? Math.max(85, Math.min(...clusters.slice(0, 4).filter((c) => colorSaturation(c.r, c.g, c.b) <= 28).map((c) => (c.r + c.g + c.b) / 3)) - tolerance * 0.75)
      : 0;
    const bgMaxLum = detectedCheckerboard
      ? Math.min(255, Math.max(...clusters.slice(0, 4).filter((c) => colorSaturation(c.r, c.g, c.b) <= 28).map((c) => (c.r + c.g + c.b) / 3)) + tolerance * 0.75)
      : 0;

    const isBgPixel = (idx4: number): boolean => {
      const a = rgba[idx4 + 3];
      if (a < 25) return true;
      const r = rgba[idx4];
      const g = rgba[idx4 + 1];
      const b = rgba[idx4 + 2];

      if (detectedCheckerboard) {
        const sat = colorSaturation(r, g, b);
        const lum = (r + g + b) / 3;
        // Neutral tile colors + anti-aliased transition grays between dark and light checkerboard tiles
        if (sat <= 24 && lum >= bgMinLum && lum <= bgMaxLum) {
          return true;
        }
      }

      for (const c of topBg) {
        if (colorDist(r, g, b, c.r, c.g, c.b) <= tolerance * 1.35) {
          return true;
        }
      }
      return false;
    };

    // 2. Edge-seeded BFS flood fill
    const visited = new Uint8Array(totalPixels);
    const isBgMask = new Uint8Array(totalPixels);
    const queue = new Int32Array(totalPixels);
    let head = 0;
    let tail = 0;

    const pushIfBg = (x: number, y: number) => {
      const p = y * width + x;
      if (visited[p]) return;
      visited[p] = 1;
      if (isBgPixel(p * 4)) {
        isBgMask[p] = 1;
        queue[tail++] = p;
      }
    };

    for (let x = 0; x < width; x++) {
      pushIfBg(x, 0);
      pushIfBg(x, height - 1);
    }
    for (let y = 0; y < height; y++) {
      pushIfBg(0, y);
      pushIfBg(width - 1, y);
    }

    while (head < tail) {
      const p = queue[head++];
      const x = p % width;
      const y = (p - x) / width;

      if (x > 0) pushIfBg(x - 1, y);
      if (x < width - 1) pushIfBg(x + 1, y);
      if (y > 0) pushIfBg(x, y - 1);
      if (y < height - 1) pushIfBg(x, y + 1);
    }

    // 3. Apply transparency & subtle 1px edge feathering on boundary pixels
    for (let p = 0; p < totalPixels; p++) {
      if (isBgMask[p]) {
        rgba[p * 4 + 3] = 0;
        removedPixels += 1;
      }
    }

    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const p = y * width + x;
        if (isBgMask[p]) continue;
        let bgNeighbors = 0;
        if (isBgMask[p - 1]) bgNeighbors++;
        if (isBgMask[p + 1]) bgNeighbors++;
        if (isBgMask[p - width]) bgNeighbors++;
        if (isBgMask[p + width]) bgNeighbors++;
        if (bgNeighbors > 0) {
          const i4 = p * 4;
          const sat = colorSaturation(rgba[i4], rgba[i4 + 1], rgba[i4 + 2]);
          const lum = (rgba[i4] + rgba[i4 + 1] + rgba[i4 + 2]) / 3;
          // Softly feather neutral halo fringes against removed checkerboard/solid edges
          if (detectedCheckerboard && sat <= 24 && lum >= bgMinLum - 20) {
            rgba[i4 + 3] = Math.round(rgba[i4 + 3] * (bgNeighbors >= 2 ? 0.15 : 0.45));
          } else if (bgNeighbors >= 2) {
            rgba[i4 + 3] = Math.round(rgba[i4 + 3] * 0.72);
          }
        }
      }
    }
  }

  // 4. Optional auto-trim transparent bounding box with a tiny breathing margin
  if (options?.trimPadding === false) {
    return { rgba, width, height, removedPixels, detectedCheckerboard };
  }

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3];
      if (a > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX || maxY <= minY) {
    return { rgba, width, height, removedPixels, detectedCheckerboard };
  }

  const pad = 6;
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropW = Math.min(width - cropX, maxX - minX + 1 + pad * 2);
  const cropH = Math.min(height - cropY, maxY - minY + 1 + pad * 2);

  if (cropW >= width - 4 && cropH >= height - 4) {
    return { rgba, width, height, removedPixels, detectedCheckerboard };
  }

  const cropped = new Uint8Array(cropW * cropH * 4);
  for (let y = 0; y < cropH; y++) {
    const srcStart = ((cropY + y) * width + cropX) * 4;
    const dstStart = y * cropW * 4;
    cropped.set(rgba.subarray(srcStart, srcStart + cropW * 4), dstStart);
  }

  return {
    rgba: cropped,
    width: cropW,
    height: cropH,
    removedPixels,
    detectedCheckerboard,
  };
}

function decodeToRawRgba(inputPath: string, width: number, height: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', [
      '-v', 'error',
      '-i', inputPath,
      '-vf', `scale=${width}:${height}:flags=lanczos`,
      '-f', 'rawvideo',
      '-pix_fmt', 'rgba',
      'pipe:1',
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    const chunks: Buffer[] = [];
    let stderr = '';
    proc.stdout.on('data', (c: Buffer) => chunks.push(c));
    proc.stderr.on('data', (c: Buffer) => { stderr += c.toString(); });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`Failed to decode logo pixels: ${stderr}`));
    });
  });
}

function encodeRgbaToPng(rgba: Uint8Array, width: number, height: number, outPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', [
      '-y',
      '-v', 'error',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgba',
      '-s', `${width}x${height}`,
      '-i', 'pipe:0',
      '-frames:v', '1',
      '-pix_fmt', 'rgba',
      outPath,
    ], { stdio: ['pipe', 'ignore', 'pipe'] });

    let stderr = '';
    proc.stderr.on('data', (c: Buffer) => { stderr += c.toString(); });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Failed to encode transparent PNG: ${stderr}`));
    });
    proc.stdin.end(Buffer.from(rgba));
  });
}

export async function createTransparentLogoPng(params: {
  inputPath: string;
  outPath: string;
  sourceWidth: number;
  sourceHeight: number;
  tolerance?: number;
}): Promise<{ width: number; height: number; removedPixels: number; detectedCheckerboard: boolean }> {
  if (!fs.existsSync(params.inputPath)) {
    throw new Error('Source logo file not found.');
  }
  // Cap working resolution to 1600px max width for fast snappy processing & crisp 4K overlays
  const scale = params.sourceWidth > 1600 ? 1600 / params.sourceWidth : 1;
  const workW = Math.max(2, Math.round(params.sourceWidth * scale));
  const workH = Math.max(2, Math.round(params.sourceHeight * scale));

  const rawBuf = await decodeToRawRgba(params.inputPath, workW, workH);
  const expected = workW * workH * 4;
  if (rawBuf.length < expected) {
    throw new Error('Decoded logo buffer was shorter than expected.');
  }

  const processed = removeLogoBackgroundRgba(
    new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, expected),
    workW,
    workH,
    { tolerance: params.tolerance ?? 30, trimPadding: true }
  );

  await encodeRgbaToPng(processed.rgba, processed.width, processed.height, params.outPath);
  return {
    width: processed.width,
    height: processed.height,
    removedPixels: processed.removedPixels,
    detectedCheckerboard: processed.detectedCheckerboard,
  };
}

function parseHexRgb(hex: string, fallback: [number, number, number]): [number, number, number] {
  const clean = (hex || '').replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return fallback;
}

/**
 * Optionally composites an outline stroke and/or rounded background box around a logo RGBA image
 * for high-contrast video watermarking when explicitly enabled by the user.
 */
export async function renderStyledWatermarkPng(params: {
  inputPath: string;
  outPath: string;
  sourceWidth: number;
  sourceHeight: number;
  outlineEnabled?: boolean;
  outlineWidthPx?: number;
  outlineColor?: string;
  bgBoxEnabled?: boolean;
  bgBoxColor?: string;
  bgBoxOpacity?: number;
  bgBoxPaddingPx?: number;
  bgBoxRadiusPx?: number;
}): Promise<{ path: string; width: number; height: number }> {
  const needOutline = Boolean(params.outlineEnabled && (params.outlineWidthPx ?? 0) > 0);
  const needBox = Boolean(params.bgBoxEnabled && (params.bgBoxOpacity ?? 0) > 0.01);
  if (!needOutline && !needBox) {
    return {
      path: params.inputPath,
      width: params.sourceWidth,
      height: params.sourceHeight,
    };
  }

  const maxW = Math.min(1200, Math.max(64, Math.round(params.sourceWidth || 640)));
  const scale = maxW / Math.max(1, params.sourceWidth || 640);
  const logoW = Math.max(16, Math.round((params.sourceWidth || 640) * scale));
  const logoH = Math.max(16, Math.round((params.sourceHeight || 200) * scale));

  const srcRaw = await decodeToRawRgba(params.inputPath, logoW, logoH);
  const outlineRad = needOutline ? Math.min(10, Math.max(1, Math.round(params.outlineWidthPx ?? 2))) : 0;
  const pad = needBox ? Math.min(48, Math.max(4, Math.round(params.bgBoxPaddingPx ?? 12))) : outlineRad;
  const outW = logoW + pad * 2;
  const outH = logoH + pad * 2;
  const outBuf = new Uint8Array(outW * outH * 4);

  // 1. Optional rounded background box
  if (needBox) {
    const [br, bg, bb] = parseHexRgb(params.bgBoxColor || '#080A0F', [8, 10, 15]);
    const ba = Math.round(Math.min(1, Math.max(0.05, params.bgBoxOpacity ?? 0.65)) * 255);
    const radius = Math.min(Math.floor(Math.min(outW, outH) / 2), Math.max(0, Math.round(params.bgBoxRadiusPx ?? 8)));
    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        let inside = true;
        if (radius > 0) {
          const cx = x < radius ? radius - x : x >= outW - radius ? x - (outW - radius - 1) : 0;
          const cy = y < radius ? radius - y : y >= outH - radius ? y - (outH - radius - 1) : 0;
          if (cx > 0 && cy > 0 && cx * cx + cy * cy > radius * radius) {
            inside = false;
          }
        }
        if (inside) {
          const i4 = (y * outW + x) * 4;
          outBuf[i4] = br;
          outBuf[i4 + 1] = bg;
          outBuf[i4 + 2] = bb;
          outBuf[i4 + 3] = ba;
        }
      }
    }
  }

  // 2. Optional pixel outline around opaque foreground pixels
  if (needOutline && outlineRad > 0) {
    const [or, og, ob] = parseHexRgb(params.outlineColor || '#000000', [0, 0, 0]);
    for (let y = 0; y < logoH; y++) {
      for (let x = 0; x < logoW; x++) {
        const srcA = srcRaw[(y * logoW + x) * 4 + 3];
        if (srcA < 64) continue;
        for (let dy = -outlineRad; dy <= outlineRad; dy++) {
          for (let dx = -outlineRad; dx <= outlineRad; dx++) {
            if (dx * dx + dy * dy > outlineRad * outlineRad) continue;
            const ox = x + pad + dx;
            const oy = y + pad + dy;
            if (ox < 0 || oy < 0 || ox >= outW || oy >= outH) continue;
            const i4 = (oy * outW + ox) * 4;
            outBuf[i4] = or;
            outBuf[i4 + 1] = og;
            outBuf[i4 + 2] = ob;
            outBuf[i4 + 3] = Math.max(outBuf[i4 + 3], 235);
          }
        }
      }
    }
  }

  // 3. Alpha-over composite foreground logo onto styled canvas
  for (let y = 0; y < logoH; y++) {
    for (let x = 0; x < logoW; x++) {
      const s4 = (y * logoW + x) * 4;
      const sa = srcRaw[s4 + 3] / 255;
      if (sa <= 0.01) continue;
      const d4 = ((y + pad) * outW + (x + pad)) * 4;
      const da = outBuf[d4 + 3] / 255;
      const finalA = sa + da * (1 - sa);
      if (finalA > 0) {
        outBuf[d4] = Math.round((srcRaw[s4] * sa + outBuf[d4] * da * (1 - sa)) / finalA);
        outBuf[d4 + 1] = Math.round((srcRaw[s4 + 1] * sa + outBuf[d4 + 1] * da * (1 - sa)) / finalA);
        outBuf[d4 + 2] = Math.round((srcRaw[s4 + 2] * sa + outBuf[d4 + 2] * da * (1 - sa)) / finalA);
        outBuf[d4 + 3] = Math.round(finalA * 255);
      }
    }
  }

  await encodeRgbaToPng(outBuf, outW, outH, params.outPath);
  return { path: params.outPath, width: outW, height: outH };
}

