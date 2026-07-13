// Deterministic synthetic room-scan fixture generator.
//
// Produces a small box-room "scan" (floor, 4 walls, one interior table box) in four
// formats that exercise every ingest-pipeline path described in the implementation plan:
//
//   1. room-textured(.glb)          - GLB, meters, Y-up, baked checker-texture PNG
//                                      (exercises the textured-GLB / unlit-textured path).
//   2. room-vertexcolor-zup-mm(.ply) - PLY MESH, deliberately authored Z-up and in
//                                      millimeters (exercises unit detection AND up-axis
//                                      correction together), vertex-colored per face.
//   3. room-points-yup-m(.ply)      - PLY POINT CLOUD (no face indices), meters, Y-up.
//   4. room-ambiguous-units(.stl)   - binary STL, no color, authored in decimeters - a
//                                      unit that is NOT one of the heuristic's candidate
//                                      scales {0.001, 0.01, 0.0254, 1}, so it deliberately
//                                      fails to land in the 1.5-20 m heuristic range at any
//                                      candidate scale and must force the low-confidence
//                                      calibration path.
//
// Every fixture is emitted twice: the full-size version, and a "-e2e" variant of
// approximately 20,000 triangles/points for fast headless CI loads.
//
// Determinism: everything here is closed-form geometry (grid-subdivided planar quads) with
// a fixed room layout - no Math.random, no Date.now, no object/map iteration whose order
// depends on runtime. Two consecutive runs must produce byte-identical output files; this
// is verified by `npm run fixtures` and re-checked in CI via `check-fixtures` semantics
// (diff two runs) - see the report from the script author for how this was confirmed.
//
// Run: `npm run fixtures` (tsx scripts/make-fixtures.ts).

import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

// ---------------------------------------------------------------------------------------
// Small vector helpers (plain tuples, no three.js dependency - keeps this script standalone
// and fast under tsx).
// ---------------------------------------------------------------------------------------

type Vec3 = readonly [number, number, number];

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}
function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function normalize(a: Vec3): Vec3 {
  const len = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / len, a[1] / len, a[2] / len];
}

// ---------------------------------------------------------------------------------------
// Room layout (world space: meters, Y-up, right-handed - the app's canonical convention).
// ---------------------------------------------------------------------------------------

const ROOM_WIDTH = 4; // X extent (meters) - the manifest's reference dimension
const ROOM_HEIGHT = 2.5; // Y extent (meters), ceiling omitted (open-top, like a real scan)
const ROOM_DEPTH = 3; // Z extent (meters)

const TABLE_SIZE: Vec3 = [0.6, 0.75, 0.6];
const TABLE_CENTER: Vec3 = [ROOM_WIDTH * 0.62, TABLE_SIZE[1] / 2, ROOM_DEPTH * 0.5];

type RGB = readonly [number, number, number];

const FACE_COLORS: Record<string, RGB> = {
  floor: [140, 120, 100],
  wallX0: [200, 80, 60],
  wallXW: [80, 140, 200],
  wallZ0: [100, 180, 100],
  wallZD: [220, 200, 80],
  tablePX: [180, 60, 180],
  tableNX: [60, 180, 180],
  tablePY: [210, 210, 210],
  tableNY: [90, 90, 90],
  tablePZ: [255, 150, 50],
  tableNZ: [50, 90, 255],
};

interface FaceSpec {
  readonly name: string;
  readonly origin: Vec3;
  readonly axisA: Vec3;
  readonly axisB: Vec3;
  readonly lenA: number;
  readonly lenB: number;
  readonly normal: Vec3;
  readonly color: RGB;
}

function roomFaces(): FaceSpec[] {
  const [tx, ty, tz] = TABLE_CENTER;
  const [sx, sy, sz] = TABLE_SIZE;
  const hx = sx / 2;
  const hy = sy / 2;
  const hz = sz / 2;
  const W = ROOM_WIDTH;
  const H = ROOM_HEIGHT;
  const D = ROOM_DEPTH;

  return [
    // Floor and four walls, interior-facing normals (a real scan only ever sees inward).
    {
      name: 'floor',
      origin: [0, 0, 0],
      axisA: [1, 0, 0],
      axisB: [0, 0, 1],
      lenA: W,
      lenB: D,
      normal: [0, 1, 0],
      color: FACE_COLORS.floor as RGB,
    },
    {
      name: 'wallX0',
      origin: [0, 0, 0],
      axisA: [0, 1, 0],
      axisB: [0, 0, 1],
      lenA: H,
      lenB: D,
      normal: [1, 0, 0],
      color: FACE_COLORS.wallX0 as RGB,
    },
    {
      name: 'wallXW',
      origin: [W, 0, 0],
      axisA: [0, 1, 0],
      axisB: [0, 0, 1],
      lenA: H,
      lenB: D,
      normal: [-1, 0, 0],
      color: FACE_COLORS.wallXW as RGB,
    },
    {
      name: 'wallZ0',
      origin: [0, 0, 0],
      axisA: [1, 0, 0],
      axisB: [0, 1, 0],
      lenA: W,
      lenB: H,
      normal: [0, 0, 1],
      color: FACE_COLORS.wallZ0 as RGB,
    },
    {
      name: 'wallZD',
      origin: [0, 0, D],
      axisA: [1, 0, 0],
      axisB: [0, 1, 0],
      lenA: W,
      lenB: H,
      normal: [0, 0, -1],
      color: FACE_COLORS.wallZD as RGB,
    },
    // Interior table box (six outward faces), sitting on the floor.
    {
      name: 'tablePX',
      origin: [tx + hx, ty - hy, tz - hz],
      axisA: [0, 1, 0],
      axisB: [0, 0, 1],
      lenA: sy,
      lenB: sz,
      normal: [1, 0, 0],
      color: FACE_COLORS.tablePX as RGB,
    },
    {
      name: 'tableNX',
      origin: [tx - hx, ty - hy, tz - hz],
      axisA: [0, 1, 0],
      axisB: [0, 0, 1],
      lenA: sy,
      lenB: sz,
      normal: [-1, 0, 0],
      color: FACE_COLORS.tableNX as RGB,
    },
    {
      name: 'tablePY',
      origin: [tx - hx, ty + hy, tz - hz],
      axisA: [0, 0, 1],
      axisB: [1, 0, 0],
      lenA: sz,
      lenB: sx,
      normal: [0, 1, 0],
      color: FACE_COLORS.tablePY as RGB,
    },
    {
      name: 'tableNY',
      origin: [tx - hx, ty - hy, tz - hz],
      axisA: [1, 0, 0],
      axisB: [0, 0, 1],
      lenA: sx,
      lenB: sz,
      normal: [0, -1, 0],
      color: FACE_COLORS.tableNY as RGB,
    },
    {
      name: 'tablePZ',
      origin: [tx - hx, ty - hy, tz + hz],
      axisA: [1, 0, 0],
      axisB: [0, 1, 0],
      lenA: sx,
      lenB: sy,
      normal: [0, 0, 1],
      color: FACE_COLORS.tablePZ as RGB,
    },
    {
      name: 'tableNZ',
      origin: [tx - hx, ty - hy, tz - hz],
      axisA: [0, 1, 0],
      axisB: [1, 0, 0],
      lenA: sy,
      lenB: sx,
      normal: [0, 0, -1],
      color: FACE_COLORS.tableNZ as RGB,
    },
  ];
}

// ---------------------------------------------------------------------------------------
// Grid-subdivided quad mesh builder. Vertices are NOT shared across faces (each face keeps
// its own flat normal/color, like real per-face scan geometry), but ARE shared within a
// face's grid, giving a realistic index buffer. Iteration order is fixed nested loops over
// plain arrays only, so vertex/index order is stable across runs by construction.
// ---------------------------------------------------------------------------------------

interface Mesh {
  positions: number[]; // meters, world space (Y-up), flat [x,y,z, ...]
  normals: number[]; // unit, flat [x,y,z, ...]
  uvs: number[]; // meters along face axes, flat [u,v, ...]
  colorsSRGB: number[]; // 0-255 per channel, flat [r,g,b, ...]
  indices: number[]; // triangle list, CCW w.r.t. `normal`
}

function emptyMesh(): Mesh {
  return { positions: [], normals: [], uvs: [], colorsSRGB: [], indices: [] };
}

function buildFace(spec: FaceSpec, nx: number, ny: number, mesh: Mesh): void {
  // u/v are the actual position-space basis directions used for this face's grid; lenU/lenV
  // are their matching extents. If the winding needs flipping to match spec.normal, u/v AND
  // lenU/lenV must swap together - texture-space uv coordinates below intentionally keep
  // using the ORIGINAL axisA/axisB-based parameterization (i/nx, j/ny against lenA/lenB),
  // since that's independent of winding and just needs to be a consistent (u,v) -> texel map.
  let u = spec.axisA;
  let v = spec.axisB;
  let lenU = spec.lenA;
  let lenV = spec.lenB;
  const computedNormal = normalize(cross(u, v));
  if (dot(computedNormal, spec.normal) < 0) {
    [u, v] = [v, u];
    [lenU, lenV] = [lenV, lenU];
  }
  const baseIndex = mesh.positions.length / 3;
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const p = add(spec.origin, add(scale(u, (lenU * i) / nx), scale(v, (lenV * j) / ny)));
      mesh.positions.push(p[0], p[1], p[2]);
      mesh.normals.push(spec.normal[0], spec.normal[1], spec.normal[2]);
      mesh.uvs.push((spec.lenA * i) / nx, (spec.lenB * j) / ny);
      mesh.colorsSRGB.push(spec.color[0], spec.color[1], spec.color[2]);
    }
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v00 = baseIndex + j * (nx + 1) + i;
      const v10 = v00 + 1;
      const v01 = v00 + (nx + 1);
      const v11 = v01 + 1;
      mesh.indices.push(v00, v10, v11, v00, v11, v01);
    }
  }
}

interface FaceRange {
  name: string;
  color: RGB;
  triangleCount: number;
}

function buildRoomMesh(targetTriangles: number): { mesh: Mesh; faceRanges: FaceRange[] } {
  const faces = roomFaces();
  const areas = faces.map((f) => f.lenA * f.lenB);
  const totalArea = areas.reduce((a, b) => a + b, 0);
  const mesh = emptyMesh();
  const faceRanges: FaceRange[] = [];
  for (let k = 0; k < faces.length; k++) {
    const f = faces[k] as FaceSpec;
    const area = areas[k] as number;
    const targetForFace = Math.max(2, Math.round((targetTriangles * area) / totalArea));
    const aspect = f.lenA / f.lenB;
    const nx = Math.max(1, Math.round(Math.sqrt((targetForFace / 2) * aspect)));
    const ny = Math.max(1, Math.round(targetForFace / (2 * nx)));
    const beforeTris = mesh.indices.length / 3;
    buildFace(f, nx, ny, mesh);
    faceRanges.push({
      name: f.name,
      color: f.color,
      triangleCount: mesh.indices.length / 3 - beforeTris,
    });
  }
  return { mesh, faceRanges };
}

// ---------------------------------------------------------------------------------------
// Minimal PNG encoder (8-bit RGB, no palette, single IDAT) - reused pattern from
// scripts/generate-matcap.mjs, extended to RGB for the checker texture.
// ---------------------------------------------------------------------------------------

let crc32Table: Uint32Array | null = null;
function makeCrc32Table(): Uint32Array {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
}
function crc32(buf: Buffer): number {
  if (crc32Table === null) crc32Table = makeCrc32Table();
  const table = crc32Table;
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    const idx = (crc ^ (buf[i] as number)) & 0xff;
    crc = (crc >>> 8) ^ (table[idx] as number);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeCheckerPNG(size: number, cell: number): Buffer {
  const stride = size * 3;
  const raw = Buffer.alloc((stride + 1) * size);
  const light: RGB = [235, 235, 235];
  const dark: RGB = [55, 60, 68];
  for (let y = 0; y < size; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const on = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0;
      const c = on ? light : dark;
      const o = rowStart + 1 + x * 3;
      raw[o] = c[0];
      raw[o + 1] = c[1];
      raw[o + 2] = c[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------------------
// GLB writer (hand-rolled). three-stdlib's GLTFExporter falls back to `document.createElement
// ('canvas')` / OffscreenCanvas for embedding image textures (see
// node_modules/three-stdlib/exporters/GLTFExporter.js `getCanvas`/`processImage`), neither of
// which exists in a plain Node process without an extra native `canvas` dependency. Writing
// the glTF JSON + binary chunk directly avoids that dependency entirely, keeps full control
// over vertex order/byte layout for determinism, and is simple for geometry this small.
// Verified: `typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined'` is
// true in this repo's plain `node`/`tsx` runs, confirming the exporter path is not viable here.
// ---------------------------------------------------------------------------------------

function pad4(buf: Buffer, fill = 0): Buffer {
  const rem = buf.length % 4;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(4 - rem, fill)]);
}

function buildGLB(mesh: Mesh): Buffer {
  const vertexCount = mesh.positions.length / 3;
  const positions = new Float32Array(mesh.positions);
  const normals = new Float32Array(mesh.normals);
  const uvs = new Float32Array(mesh.uvs);
  const useUint32 = vertexCount > 65535;
  const indices = useUint32 ? new Uint32Array(mesh.indices) : new Uint16Array(mesh.indices);
  const png = encodeCheckerPNG(64, 8);

  const posBuf = pad4(Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength));
  const normBuf = pad4(Buffer.from(normals.buffer, normals.byteOffset, normals.byteLength));
  const uvBuf = pad4(Buffer.from(uvs.buffer, uvs.byteOffset, uvs.byteLength));
  const idxBuf = pad4(Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength));
  const imgBuf = pad4(png);

  interface BufferView {
    buffer: 0;
    byteOffset: number;
    byteLength: number;
    target?: number;
  }
  const bufferViews: BufferView[] = [];
  let offset = 0;
  function addBV(buf: Buffer, target?: number): number {
    const bv: BufferView = { buffer: 0, byteOffset: offset, byteLength: buf.length };
    if (target !== undefined) bv.target = target;
    bufferViews.push(bv);
    offset += buf.length;
    return bufferViews.length - 1;
  }
  const posBVIndex = addBV(posBuf, 34962);
  const normBVIndex = addBV(normBuf, 34962);
  const uvBVIndex = addBV(uvBuf, 34962);
  const idxBVIndex = addBV(idxBuf, 34963);
  const imgBVIndex = addBV(imgBuf);

  const bin = Buffer.concat([posBuf, normBuf, uvBuf, idxBuf, imgBuf]);

  const posMin: [number, number, number] = [Infinity, Infinity, Infinity];
  const posMax: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertexCount; i++) {
    for (let c = 0; c < 3; c++) {
      const val = positions[i * 3 + c] as number;
      if (val < (posMin[c] as number)) posMin[c] = val;
      if (val > (posMax[c] as number)) posMax[c] = val;
    }
  }

  const gltf = {
    asset: { version: '2.0', generator: 'shelves-make-fixtures' },
    extensionsUsed: ['KHR_materials_unlit'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'room' }],
    meshes: [
      {
        name: 'room',
        primitives: [
          { attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 },
        ],
      },
    ],
    materials: [
      {
        name: 'room-checker',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0,
          roughnessFactor: 1,
        },
        extensions: { KHR_materials_unlit: {} },
      },
    ],
    textures: [{ sampler: 0, source: 0 }],
    samplers: [{ magFilter: 9728, minFilter: 9728, wrapS: 10497, wrapT: 10497 }],
    images: [{ mimeType: 'image/png', bufferView: imgBVIndex }],
    accessors: [
      {
        bufferView: posBVIndex,
        componentType: 5126,
        count: vertexCount,
        type: 'VEC3',
        min: posMin,
        max: posMax,
      },
      { bufferView: normBVIndex, componentType: 5126, count: vertexCount, type: 'VEC3' },
      { bufferView: uvBVIndex, componentType: 5126, count: vertexCount, type: 'VEC2' },
      {
        bufferView: idxBVIndex,
        componentType: useUint32 ? 5125 : 5123,
        count: indices.length,
        type: 'SCALAR',
      },
    ],
    bufferViews,
    buffers: [{ byteLength: bin.length }],
  };

  let jsonBuf: Buffer = Buffer.from(JSON.stringify(gltf), 'utf8');
  jsonBuf = pad4(jsonBuf, 0x20); // glTF spec: JSON chunk padded with spaces

  const jsonChunkHeader = Buffer.alloc(8);
  jsonChunkHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonChunkHeader.write('JSON', 4, 'ascii');

  const binChunkHeader = Buffer.alloc(8);
  binChunkHeader.writeUInt32LE(bin.length, 0);
  binChunkHeader.write('BIN\0', 4, 'ascii');

  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  const totalLength = 12 + 8 + jsonBuf.length + 8 + bin.length;
  header.writeUInt32LE(totalLength, 8);

  return Buffer.concat([header, jsonChunkHeader, jsonBuf, binChunkHeader, bin]);
}

// ---------------------------------------------------------------------------------------
// PLY writers (hand-rolled binary_little_endian - deterministic byte layout, no reliance on
// three-stdlib's PLYExporter internals).
// ---------------------------------------------------------------------------------------

/** World (Y-up, meters) -> file (Z-up, millimeters). Matches the app's documented -90 deg
 *  X-axis up-correction: world = R(-90, X) * file, i.e. file.x = world.x, file.y = -world.z,
 *  file.z = world.y; then scaled by 1000 for millimeters. */
function worldToZupMm(x: number, y: number, z: number): Vec3 {
  return [x * 1000, -z * 1000, y * 1000];
}

function buildPLYVertexColorMesh(mesh: Mesh): Buffer {
  const vertexCount = mesh.positions.length / 3;
  const faceCount = mesh.indices.length / 3;
  const header =
    'ply\n' +
    'format binary_little_endian 1.0\n' +
    'comment shelves synthetic fixture - Z-up, millimeters, vertex-colored mesh\n' +
    `element vertex ${vertexCount}\n` +
    'property float x\n' +
    'property float y\n' +
    'property float z\n' +
    'property uchar red\n' +
    'property uchar green\n' +
    'property uchar blue\n' +
    `element face ${faceCount}\n` +
    'property list uchar int vertex_indices\n' +
    'end_header\n';
  const headerBuf = Buffer.from(header, 'ascii');

  const vertexBuf = Buffer.alloc(vertexCount * (4 * 3 + 3));
  let off = 0;
  for (let i = 0; i < vertexCount; i++) {
    const wx = mesh.positions[i * 3] as number;
    const wy = mesh.positions[i * 3 + 1] as number;
    const wz = mesh.positions[i * 3 + 2] as number;
    const [fx, fy, fz] = worldToZupMm(wx, wy, wz);
    vertexBuf.writeFloatLE(fx, off);
    off += 4;
    vertexBuf.writeFloatLE(fy, off);
    off += 4;
    vertexBuf.writeFloatLE(fz, off);
    off += 4;
    vertexBuf[off++] = mesh.colorsSRGB[i * 3] as number;
    vertexBuf[off++] = mesh.colorsSRGB[i * 3 + 1] as number;
    vertexBuf[off++] = mesh.colorsSRGB[i * 3 + 2] as number;
  }

  const faceBuf = Buffer.alloc(faceCount * (1 + 4 * 3));
  off = 0;
  for (let i = 0; i < faceCount; i++) {
    faceBuf[off++] = 3;
    faceBuf.writeInt32LE(mesh.indices[i * 3] as number, off);
    off += 4;
    faceBuf.writeInt32LE(mesh.indices[i * 3 + 1] as number, off);
    off += 4;
    faceBuf.writeInt32LE(mesh.indices[i * 3 + 2] as number, off);
    off += 4;
  }

  return Buffer.concat([headerBuf, vertexBuf, faceBuf]);
}

function buildPLYPointCloud(mesh: Mesh): Buffer {
  const vertexCount = mesh.positions.length / 3;
  const header =
    'ply\n' +
    'format binary_little_endian 1.0\n' +
    'comment shelves synthetic fixture - Y-up, meters, point cloud (no faces)\n' +
    `element vertex ${vertexCount}\n` +
    'property float x\n' +
    'property float y\n' +
    'property float z\n' +
    'end_header\n';
  const headerBuf = Buffer.from(header, 'ascii');
  const buf = Buffer.alloc(vertexCount * 12);
  for (let i = 0; i < vertexCount; i++) {
    buf.writeFloatLE(mesh.positions[i * 3] as number, i * 12);
    buf.writeFloatLE(mesh.positions[i * 3 + 1] as number, i * 12 + 4);
    buf.writeFloatLE(mesh.positions[i * 3 + 2] as number, i * 12 + 8);
  }
  return Buffer.concat([headerBuf, buf]);
}

// ---------------------------------------------------------------------------------------
// STL writer (hand-rolled binary STL). STL has no index buffer, so faces are expanded to a
// flat non-indexed triangle list. Coordinates are scaled by 10 ("decimeters") - a unit not
// in the ingest heuristic's candidate scale set {0.001, 0.01, 0.0254, 1}, so no candidate
// lands the bbox in the 1.5-20 m plausible range and the low-confidence forced-calibration
// path is exercised. True unit scale to recover meters is 0.1 (recorded in the manifest).
// ---------------------------------------------------------------------------------------

const STL_RAW_SCALE = 10; // meters -> "decimeters" (deliberately ambiguous unit)

function buildSTL(mesh: Mesh): Buffer {
  const triCount = mesh.indices.length / 3;
  const header = Buffer.alloc(80);
  header.write('shelves synthetic fixture - STL, ambiguous units (decimeters)', 0, 'ascii');
  const countBuf = Buffer.alloc(4);
  countBuf.writeUInt32LE(triCount, 0);
  const triBuf = Buffer.alloc(triCount * 50);
  let off = 0;
  for (let t = 0; t < triCount; t++) {
    const ia = mesh.indices[t * 3] as number;
    const ib = mesh.indices[t * 3 + 1] as number;
    const ic = mesh.indices[t * 3 + 2] as number;
    const nx = mesh.normals[ia * 3] as number;
    const ny = mesh.normals[ia * 3 + 1] as number;
    const nz = mesh.normals[ia * 3 + 2] as number;
    triBuf.writeFloatLE(nx, off);
    off += 4;
    triBuf.writeFloatLE(ny, off);
    off += 4;
    triBuf.writeFloatLE(nz, off);
    off += 4;
    for (const idx of [ia, ib, ic]) {
      triBuf.writeFloatLE((mesh.positions[idx * 3] as number) * STL_RAW_SCALE, off);
      off += 4;
      triBuf.writeFloatLE((mesh.positions[idx * 3 + 1] as number) * STL_RAW_SCALE, off);
      off += 4;
      triBuf.writeFloatLE((mesh.positions[idx * 3 + 2] as number) * STL_RAW_SCALE, off);
      off += 4;
    }
    triBuf.writeUInt16LE(0, off);
    off += 2;
  }
  return Buffer.concat([header, countBuf, triBuf]);
}

// ---------------------------------------------------------------------------------------
// sRGB <-> linear (matches the app's PLY vertex-color hygiene step).
// ---------------------------------------------------------------------------------------

function srgbToLinear(c8: number): number {
  const cs = c8 / 255;
  return cs <= 0.04045 ? cs / 12.92 : ((cs + 0.055) / 1.055) ** 2.4;
}

// ---------------------------------------------------------------------------------------
// Manifest types.
// ---------------------------------------------------------------------------------------

type UnitConfidence = 'high' | 'medium' | 'low';

interface UpCorrection {
  axis: 'x' | 'y' | 'z';
  degrees: number;
}

interface FixtureEntry {
  id: string;
  filename: string;
  format: 'glb' | 'ply-mesh' | 'ply-points' | 'stl';
  variant: 'full' | 'e2e';
  triangleCount?: number;
  pointCount?: number;
  fileSizeBytes: number;
  expected: {
    unitScale: number;
    unitConfidence: UnitConfidence;
    upCorrection: UpCorrection | null;
  };
  referenceDimensionMeters: { label: string; axis: 'x' | 'y' | 'z'; value: number };
  vertexColorReference?: { face: string; srgb: RGB; linear: [number, number, number] };
  notes?: string;
}

// ---------------------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------------------

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(HERE, '../fixtures');

const FULL_TARGET_TRIANGLES = 40_000;
const E2E_TARGET_TRIANGLES = 20_000;

const REFERENCE_DIMENSION = { label: 'roomWidth', axis: 'x' as const, value: ROOM_WIDTH };

function writeFixture(filename: string, data: Buffer): { filename: string; bytes: number } {
  if (!existsSync(FIXTURES_DIR)) mkdirSync(FIXTURES_DIR, { recursive: true });
  const full = path.join(FIXTURES_DIR, filename);
  writeFileSync(full, data);
  return { filename, bytes: statSync(full).size };
}

function main(): void {
  const manifestFixtures: FixtureEntry[] = [];

  for (const variant of ['full', 'e2e'] as const) {
    const targetTriangles = variant === 'full' ? FULL_TARGET_TRIANGLES : E2E_TARGET_TRIANGLES;
    const { mesh, faceRanges } = buildRoomMesh(targetTriangles);
    const suffix = variant === 'e2e' ? '-e2e' : '';
    const triangleCount = mesh.indices.length / 3;

    // 1. Textured GLB - meters, Y-up.
    {
      const filename = `room-textured${suffix}.glb`;
      const { bytes } = writeFixture(filename, buildGLB(mesh));
      manifestFixtures.push({
        id: `glb-${variant}`,
        filename,
        format: 'glb',
        variant,
        triangleCount,
        fileSizeBytes: bytes,
        expected: { unitScale: 1, unitConfidence: 'high', upCorrection: null },
        referenceDimensionMeters: REFERENCE_DIMENSION,
        notes: 'Authored directly in meters, Y-up; only scale=1 lands the bbox in 1.5-20 m.',
      });
    }

    // 2. Vertex-colored PLY mesh - Z-up, millimeters.
    {
      const filename = `room-vertexcolor-zup-mm${suffix}.ply`;
      const { bytes } = writeFixture(filename, buildPLYVertexColorMesh(mesh));
      const floor = faceRanges.find((f) => f.name === 'floor');
      const srgb = (floor?.color ?? FACE_COLORS.floor) as RGB;
      const linear: [number, number, number] = [
        srgbToLinear(srgb[0]),
        srgbToLinear(srgb[1]),
        srgbToLinear(srgb[2]),
      ];
      manifestFixtures.push({
        id: `ply-mesh-${variant}`,
        filename,
        format: 'ply-mesh',
        variant,
        triangleCount,
        fileSizeBytes: bytes,
        expected: {
          unitScale: 0.001,
          unitConfidence: 'high',
          upCorrection: { axis: 'x', degrees: -90 },
        },
        referenceDimensionMeters: REFERENCE_DIMENSION,
        vertexColorReference: { face: 'floor', srgb, linear },
        notes:
          'Authored Z-up in millimeters; raw bbox only lands in 1.5-20 m at scale=0.001, ' +
          'and face-normal histogram peaks on Z, requiring the -90 deg X up-correction.',
      });
    }

    // 3. PLY point cloud (no faces) - meters, Y-up.
    {
      const filename = `room-points-yup-m${suffix}.ply`;
      const { bytes } = writeFixture(filename, buildPLYPointCloud(mesh));
      manifestFixtures.push({
        id: `ply-points-${variant}`,
        filename,
        format: 'ply-points',
        variant,
        pointCount: mesh.positions.length / 3,
        fileSizeBytes: bytes,
        expected: { unitScale: 1, unitConfidence: 'high', upCorrection: null },
        referenceDimensionMeters: REFERENCE_DIMENSION,
        notes: 'No face indices; vertex positions only, meters, Y-up.',
      });
    }

    // 4. Binary STL - ambiguous units (decimeters), no color.
    {
      const filename = `room-ambiguous-units${suffix}.stl`;
      const { bytes } = writeFixture(filename, buildSTL(mesh));
      manifestFixtures.push({
        id: `stl-${variant}`,
        filename,
        format: 'stl',
        variant,
        triangleCount,
        fileSizeBytes: bytes,
        expected: { unitScale: 1, unitConfidence: 'low', upCorrection: null },
        referenceDimensionMeters: REFERENCE_DIMENSION,
        notes:
          'Authored in decimeters (true unitScale=0.1), which is not one of the heuristic ' +
          'candidate scales {0.001, 0.01, 0.0254, 1}; no candidate lands the bbox in 1.5-20 m, ' +
          'so the heuristic must fall back to unitScale=1 with low confidence and force the ' +
          'calibration banner. The scale needed to recover the true 4 m room width is 0.1.',
      });
    }
  }

  const manifest = {
    schemaVersion: 1,
    description:
      'Deterministic synthetic room-scan fixtures for the Shelves ingest pipeline. ' +
      'Generated by scripts/make-fixtures.ts - re-run `npm run fixtures` to regenerate; ' +
      'output is byte-stable across runs given the same script.',
    room: {
      widthMeters: ROOM_WIDTH,
      heightMeters: ROOM_HEIGHT,
      depthMeters: ROOM_DEPTH,
      tableSizeMeters: TABLE_SIZE,
      tableCenterMeters: TABLE_CENTER,
    },
    unitHeuristicCandidateScales: [0.001, 0.01, 0.0254, 1],
    unitHeuristicPlausibleRangeMeters: [1.5, 20],
    fixtures: manifestFixtures,
  };

  const manifestPath = path.join(FIXTURES_DIR, 'manifest.json');
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  console.log('Generated fixtures:');
  for (const f of manifestFixtures) {
    const count = f.triangleCount !== undefined ? `${f.triangleCount} tris` : `${f.pointCount} pts`;
    console.log(`  ${f.filename.padEnd(34)} ${count.padEnd(12)} ${f.fileSizeBytes} bytes`);
  }
  console.log(`  ${'manifest.json'.padEnd(34)} ${statSync(manifestPath).size} bytes`);
}

main();
