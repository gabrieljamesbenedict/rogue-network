'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

// Generates a crisp 512x512 RGBA PNG matching apps/web/public/icon.svg:
// - Rounded square paper background (#F6F5F1) with subtle border (#D9D6CE)
// - Signal Cobalt (#1E5A78) center dot and symmetrical signal arcs

const SIZE = 512;
const SCALE = SIZE / 64;
const SAMPLES = 4; // 4x4 supersampling for clean anti-aliasing

const BG = [0xf6, 0xf5, 0xf1];
const BORDER = [0xd9, 0xd6, 0xce];
const ACCENT = [0x1e, 0x5a, 0x78];

function roundedRectSdf(px, py, cx, cy, halfW, halfH, r) {
  const qx = Math.abs(px - cx) - (halfW - r);
  const qy = Math.abs(py - cy) - (halfH - r);
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return out + inside - r;
}

function arcSegmentDist(px, py, cx, cy, radius, startRad, endRad) {
  const dx = px - cx;
  const dy = py - cy;
  let angle = Math.atan2(dy, dx);

  // Normalize angle relative to the midpoint of the arc
  const mid = (startRad + endRad) / 2;
  const halfSpan = (endRad - startRad) / 2;
  let diff = angle - mid;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;

  if (Math.abs(diff) <= halfSpan) {
    return Math.abs(Math.hypot(dx, dy) - radius);
  }

  // Distance to the closest rounded endpoint cap
  const sx = cx + radius * Math.cos(startRad);
  const sy = cy + radius * Math.sin(startRad);
  const ex = cx + radius * Math.cos(endRad);
  const ey = cy + radius * Math.sin(endRad);
  return Math.min(Math.hypot(px - sx, py - sy), Math.hypot(px - ex, py - ey));
}

function sampleColor(x64, y64) {
  // Outer rounded rect: 0..64, rx=12
  const outerSdf = roundedRectSdf(x64, y64, 32, 32, 32, 32, 12);
  if (outerSdf > 0) {
    return [0, 0, 0, 0];
  }

  let r = BG[0];
  let g = BG[1];
  let b = BG[2];

  // Border rect: x=2..62, y=2..62, rx=10, stroke-width=2
  const borderSdf = Math.abs(roundedRectSdf(x64, y64, 32, 32, 30, 30, 10));
  if (borderSdf <= 1.0) {
    r = BORDER[0];
    g = BORDER[1];
    b = BORDER[2];
  }

  // Center circle: (32, 32), r=5
  const centerDist = Math.hypot(x64 - 32, y64 - 32);
  let onAccent = centerDist <= 5.0;

  // Signal arcs: r=14 and r=24, +/-45 deg on left and right, stroke-width=3.5 (half=1.75)
  if (!onAccent) {
    const halfStroke = 1.75;
    const deg45 = Math.PI / 4;
    const deg135 = (3 * Math.PI) / 4;
    const deg225 = (5 * Math.PI) / 4;
    if (
      arcSegmentDist(x64, y64, 32, 32, 14, -deg45, deg45) <= halfStroke ||
      arcSegmentDist(x64, y64, 32, 32, 14, deg135, deg225) <= halfStroke ||
      arcSegmentDist(x64, y64, 32, 32, 24, -deg45, deg45) <= halfStroke ||
      arcSegmentDist(x64, y64, 32, 32, 24, deg135, deg225) <= halfStroke
    ) {
      onAccent = true;
    }
  }

  if (onAccent) {
    r = ACCENT[0];
    g = ACCENT[1];
    b = ACCENT[2];
  }

  return [r, g, b, 255];
}

// CRC32 table for PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildPng() {
  const stride = SIZE * 4 + 1;
  const raw = Buffer.alloc(stride * SIZE);
  const invSamples = 1 / (SAMPLES * SAMPLES);

  for (let y = 0; y < SIZE; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // Filter type 0 (None)
    for (let x = 0; x < SIZE; x++) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;

      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const x64 = (x + (sx + 0.5) / SAMPLES) / SCALE;
          const y64 = (y + (sy + 0.5) / SAMPLES) / SCALE;
          const [sr, sg, sb, sa] = sampleColor(x64, y64);
          const alphaFrac = sa / 255;
          rSum += sr * alphaFrac;
          gSum += sg * alphaFrac;
          bSum += sb * alphaFrac;
          aSum += sa;
        }
      }

      const alpha = aSum * invSamples;
      const idx = rowOffset + 1 + x * 4;
      if (alpha > 0.5) {
        const alphaFrac = alpha / 255;
        raw[idx] = Math.min(255, Math.round((rSum * invSamples) / alphaFrac));
        raw[idx + 1] = Math.min(255, Math.round((gSum * invSamples) / alphaFrac));
        raw[idx + 2] = Math.min(255, Math.round((bSum * invSamples) / alphaFrac));
        raw[idx + 3] = Math.min(255, Math.round(alpha));
      } else {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const outPath = path.resolve(__dirname, '..', 'assets', 'icon.png');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, buildPng());
console.log(`[desktop] Generated ${SIZE}x${SIZE} icon at ${outPath}`);
