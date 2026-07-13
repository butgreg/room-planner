// One-off generator for a neutral gray clay matcap texture used by pipeline/materials.ts
// for colorless STL/PLY scan meshes. Run with `node scripts/generate-matcap.mjs`.
// Writes public/matcaps/neutral-clay.png (128x128, 8-bit grayscale PNG, no external deps).

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const SIZE = 128;
const OUT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../public/matcaps/neutral-clay.png',
);

function crc32(buf) {
  if (!crc32.table) {
    crc32.table = makeTable();
  }
  const table = crc32.table;
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    const c = table[(crc ^ buf[i]) & 0xff];
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;

  function makeTable() {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let cc = n;
      for (let k = 0; k < 8; k++) {
        cc = cc & 1 ? 0xedb88320 ^ (cc >>> 1) : cc >>> 1;
      }
      t[n] = cc >>> 0;
    }
    return t;
  }
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

// Render a simple matte hemisphere lit from upper-left: a classic neutral clay matcap.
const raw = Buffer.alloc(SIZE * (1 + SIZE)); // 1 filter byte + SIZE gray bytes per row
const lightDir = normalize([0.35, 0.5, 0.85]);

for (let y = 0; y < SIZE; y++) {
  const rowStart = y * (SIZE + 1);
  raw[rowStart] = 0; // filter type: none
  for (let x = 0; x < SIZE; x++) {
    const nx = (x + 0.5) / SIZE - 0.5;
    const ny = 0.5 - (y + 0.5) / SIZE;
    const r2 = (nx * nx + ny * ny) * 4; // normalize so circle fills the square
    let gray;
    if (r2 > 1) {
      // outside the sphere silhouette: flat background matching the rim tone
      gray = 0.22;
    } else {
      const nz = Math.sqrt(Math.max(0, 1 - r2));
      const nlen = Math.hypot(nx * 2, ny * 2, nz);
      const nrm = [(nx * 2) / nlen, (ny * 2) / nlen, nz / nlen];
      const diffuse = Math.max(0, dot(nrm, lightDir));
      const rim = (1 - nz) ** 2 * 0.12;
      gray = 0.28 + diffuse * 0.58 + rim;
    }
    raw[rowStart + 1 + x] = Math.round(clamp01(gray) * 255);
  }
}

function normalize(v) {
  const len = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / len, v[1] / len, v[2] / len];
}
function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 0; // color type: grayscale
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const png = Buffer.concat([
  signature,
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0)),
]);

writeFileSync(OUT, png);
console.log(`wrote ${OUT} (${png.length} bytes)`);
