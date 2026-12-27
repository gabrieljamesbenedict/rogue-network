'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

// Generates a crisp 512x512 RGBA PNG of Rogue Network's 5-node P2P topology logo:
// - Rounded square warm paper background (#F6F5F1) with Signal Cobalt (#1E5A78) rounded border
// - 5 equal rounded-square nodes (#FFFFFF fill, #1E5A78 stroke) connected orthogonally:
//   - Top-center <-> Top-right (horizontal)
//   - Top-center <-> Center (vertical)
//   - Center (left) -> 90-deg elbow down -> Bottom-left (top)
//   - Center (right) -> 90-deg elbow down -> Bottom-right (top)

const SIZE = 512;
const SCALE = SIZE / 64;
const SAMPLES = 4; // 4x4 supersampling for clean anti-aliasing

const BG = [0xf6, 0xf5, 0xf1];
const WHITE = [0xff, 0xff, 0xff];
const COBALT = [0x1e, 0x5a, 0x78];

// Layout in 64x64 logical units
const NODE_HALF = 5.75;
const NODE_RADIUS = 2.3;
const STROKE_HALF = 0.85; // 1.7px stroke width in 64x64 (~13.6px in 512x512)
const LINK_HALF = 0.85;
const ELBOW_R = 2.2;

const NODES = [
  { cx: 32, cy: 15 }, // Top-center
  { cx: 48, cy: 15 }, // Top-right
  { cx: 32, cy: 31 }, // Center
  { cx: 16, cy: 49 }, // Bottom-left
  { cx: 48, cy: 49 }, // Bottom-right
];

function roundedRectSdf(px, py, cx, cy, halfW, halfH, r) {
  const qx = Math.abs(px - cx) - (halfW - r);
  const qy = Math.abs(py - cy) - (halfH - r);
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return out + inside - r;
}

function segmentDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq)) : 0;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function arcDist(px, py, cx, cy, radius, startRad, endRad) {
  const dx = px - cx;
  const dy = py - cy;
  const angle = Math.atan2(dy, dx);
  const mid = (startRad + endRad) / 2;
  const halfSpan = (endRad - startRad) / 2;
  let diff = angle - mid;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;

  if (Math.abs(diff) <= halfSpan) {
    return Math.abs(Math.hypot(dx, dy) - radius);
  }
  const sx = cx + radius * Math.cos(startRad);
  const sy = cy + radius * Math.sin(startRad);
  const ex = cx + radius * Math.cos(endRad);
  const ey = cy + radius * Math.sin(endRad);
  return Math.min(Math.hypot(px - sx, py - sy), Math.hypot(px - ex, py - ey));
}

function connectorDist(px, py) {
  let d = Infinity;

  // 1. Top-center (right edge x=38) <-> Top-right (left edge x=42) at y=15
  d = Math.min(d, segmentDist(px, py, 38, 15, 42, 15));

  // 2. Top-center (bottom edge y=21) <-> Center (top edge y=25) at x=32
  d = Math.min(d, segmentDist(px, py, 32, 21, 32, 25));

  // 3. Center (left edge x=26, y=31) -> rounded 90-deg elbow at (16, 31) -> Bottom-left (top edge y=43, x=16)
  d = Math.min(d, segmentDist(px, py, 26, 31, 16 + ELBOW_R, 31));
  d = Math.min(d, segmentDist(px, py, 16, 31 + ELBOW_R, 16, 43));
  d = Math.min(d, arcDist(px, py, 16 + ELBOW_R, 31 + ELBOW_R, ELBOW_R, Math.PI, (3 * Math.PI) / 2));

  // 4. Center (right edge x=38, y=31) -> rounded 90-deg elbow at (48, 31) -> Bottom-right (top edge y=43, x=48)
  d = Math.min(d, segmentDist(px, py, 38, 31, 48 - ELBOW_R, 31));
  d = Math.min(d, segmentDist(px, py, 48, 31 + ELBOW_R, 48, 43));
  d = Math.min(d, arcDist(px, py, 48 - ELBOW_R, 31 + ELBOW_R, ELBOW_R, -Math.PI / 2, 0));

  return d;
}

function sampleColor(x64, y64) {
  // Outer rounded square canvas: 0..64, rx=12
  const outerSdf = roundedRectSdf(x64, y64, 32, 32, 32, 32, 12);
  if (outerSdf > 0) {
    return [0, 0, 0, 0];
  }

  let r = BG[0];
  let g = BG[1];
  let b = BG[2];

  // Crisp Signal Cobalt outer rounded border: 2.5..61.5, rx=10, stroke=2.2
  const borderSdf = Math.abs(roundedRectSdf(x64, y64, 32, 32, 29.5, 29.5, 10));
  if (borderSdf <= STROKE_HALF) {
    return [COBALT[0], COBALT[1], COBALT[2], 255];
  }

  // Orthogonal connectors (drawn underneath node strokes)
  if (connectorDist(x64, y64) <= LINK_HALF) {
    r = COBALT[0];
    g = COBALT[1];
    b = COBALT[2];
  }

  // 5 equal rounded-square nodes (#FFFFFF fill, #1E5A78 stroke)
  for (let i = 0; i < NODES.length; i += 1) {
    const node = NODES[i];
    const sdf = roundedRectSdf(x64, y64, node.cx, node.cy, NODE_HALF, NODE_HALF, NODE_RADIUS);
    if (Math.abs(sdf) <= STROKE_HALF) {
      return [COBALT[0], COBALT[1], COBALT[2], 255];
    }
    if (sdf < 0) {
      return [WHITE[0], WHITE[1], WHITE[2], 255];
    }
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
