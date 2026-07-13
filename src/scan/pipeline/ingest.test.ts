// Node-side ingest invariant tests (per the plan's Verification section).
//
// Runs each `scripts/make-fixtures.ts` output through the REAL, Node-runnable pipeline stage
// functions (units.ts, orient.ts, hygiene.ts, materials.ts) and asserts against
// fixtures/manifest.json's recorded ground truth.
//
// `ingestScanFile` itself is not called directly: GLB parsing goes through
// `loaders/gltf.ts`'s GLTFLoader, whose image-texture decode path needs `self`/`document`/
// `createImageBitmap` (browser-only) even for a plain PNG with no KTX2/Draco - confirmed by
// hand in this suite's development (`GLTFLoader.parseAsync` throws `ReferenceError: self is not
// defined` in a bare Node process). PLY/STL parsing goes through a dedicated Web Worker
// (`loaders/geometry.worker.ts`) that isn't spun up under vitest's node environment either.
//
// So per the task brief: PLY/STL are parsed here with three-stdlib's PLYLoader/STLLoader
// directly (confirmed Node-safe - they only touch ArrayBuffers) using the exact same
// buffer-extraction logic as geometry.worker.ts, then fed into the real hygiene/units/orient/
// materials stage functions. GLB's container (JSON + BIN chunks) is parsed by hand here (a
// small, test-only reader) since the fixture is a plain, uncompressed glTF with one POSITION/
// NORMAL/TEXCOORD_0/indices accessor set - no Draco/KTX2 involved - so a minimal reader is
// sufficient to get real geometry + real material JSON into the pipeline stage functions.
// `assignScanMaterials`'s matcap branch additionally needs a `document.createElementNS` stub
// (`TextureLoader` -> `ImageLoader` -> `document.createElementNS`), provided for the whole file
// below; it is never awaited/decoded, only used to construct a `Texture` handle synchronously,
// matching how the browser pipeline behaves before the image itself finishes loading.

/// <reference types="node" />
//
// This file needs Node's ambient types (`Buffer`, `import.meta.dirname`, `node:fs`/`node:path`)
// which `tsconfig.app.json` doesn't include by default (`types: ["vite/client"]` only, since app
// source never touches Node APIs) - the reference above pulls in `@types/node` for this file only.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  Box3,
  type Box3 as Box3Type,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Texture,
} from 'three';
import { PLYLoader, STLLoader } from 'three-stdlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ParsedAttributeBuffers } from '../loaders/workerClient';
import { runPlyHygiene, runStlHygiene } from './hygiene';
import { assignScanMaterials } from './materials';
import { orientScan } from './orient';
import { glbUnitScale, inferUnitScale } from './units';

// ---------------------------------------------------------------------------------------
// Manifest types (mirrors the subset of fixtures/manifest.json this suite reads).
// ---------------------------------------------------------------------------------------

interface ManifestUpCorrection {
  axis: 'x' | 'y' | 'z';
  degrees: number;
}

interface ManifestFixtureEntry {
  id: string;
  filename: string;
  format: 'glb' | 'ply-mesh' | 'ply-points' | 'stl';
  variant: 'full' | 'e2e';
  expected: {
    unitScale: number;
    unitConfidence: 'high' | 'medium' | 'low';
    upCorrection: ManifestUpCorrection | null;
  };
  vertexColorReference?: {
    face: string;
    srgb: [number, number, number];
    linear: [number, number, number];
  };
}

interface Manifest {
  room: { widthMeters: number; heightMeters: number; depthMeters: number };
  fixtures: ManifestFixtureEntry[];
}

const FIXTURES_DIR = path.resolve(import.meta.dirname, '../../../fixtures');

function loadManifest(): Manifest {
  const raw = readFileSync(path.join(FIXTURES_DIR, 'manifest.json'), 'utf8');
  return JSON.parse(raw) as Manifest;
}

const manifest = loadManifest();

function getFixture(id: string): ManifestFixtureEntry {
  const entry = manifest.fixtures.find((f) => f.id === id);
  if (!entry) throw new Error(`fixtures/manifest.json has no fixture with id "${id}"`);
  return entry;
}

function fixturePath(filename: string): string {
  return path.join(FIXTURES_DIR, filename);
}

function maxDimOf(box: Box3Type): number {
  return Math.max(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z);
}

// ---------------------------------------------------------------------------------------
// PLY/STL: exactly the buffer-extraction logic geometry.worker.ts uses (three-stdlib's
// PLYLoader/STLLoader are Node-safe - confirmed by hand, they touch only ArrayBuffers/strings).
// ---------------------------------------------------------------------------------------

function toFloat32(arr: ArrayLike<number>): Float32Array {
  return arr instanceof Float32Array ? arr : new Float32Array(arr);
}
function toUint32(arr: ArrayLike<number>): Uint32Array {
  return arr instanceof Uint32Array ? arr : new Uint32Array(arr);
}

function parseFixtureBuffers(filePath: string, format: 'ply' | 'stl'): ParsedAttributeBuffers {
  const nodeBuffer = readFileSync(filePath);
  const arrayBuffer = nodeBuffer.buffer.slice(
    nodeBuffer.byteOffset,
    nodeBuffer.byteOffset + nodeBuffer.byteLength,
  ) as ArrayBuffer;
  const geometry =
    format === 'ply' ? new PLYLoader().parse(arrayBuffer) : new STLLoader().parse(arrayBuffer);

  const position = geometry.getAttribute('position');
  if (!position) throw new Error(`${filePath}: parsed geometry has no position attribute.`);
  const normalAttr = geometry.getAttribute('normal');
  const colorAttr = geometry.getAttribute('color');
  const index = geometry.getIndex();

  const positionArray = toFloat32(position.array);
  const normalArray = normalAttr ? toFloat32(normalAttr.array) : null;
  const colorArray = colorAttr ? toFloat32(colorAttr.array) : null;
  const indexArray = index ? toUint32(index.array) : null;

  return {
    position: positionArray,
    normal: normalArray,
    color: colorArray,
    index: indexArray,
    colorItemSize: colorAttr?.itemSize ?? null,
    isPointCloud: format === 'ply' && indexArray === null,
    vertexCount: positionArray.length / 3,
  };
}

// ---------------------------------------------------------------------------------------
// GLB: minimal hand-rolled container reader for this suite only. The fixture is an
// uncompressed glTF (no Draco/KTX2/meshopt), so this only needs to walk the JSON+BIN chunk pair
// and resolve one POSITION accessor + one indices accessor, which is enough to feed
// orient.ts/materials.ts real geometry and real material JSON without touching GLTFLoader's
// browser-only image decode path.
// ---------------------------------------------------------------------------------------

const GLB_COMPONENT_TYPE_FLOAT = 5126;
const GLB_COMPONENT_TYPE_UINT32 = 5125;
const GLB_COMPONENT_TYPE_UINT16 = 5123;

interface GlbAccessor {
  bufferView: number;
  componentType: number;
  count: number;
  type: 'SCALAR' | 'VEC2' | 'VEC3';
}
interface GlbBufferView {
  byteOffset?: number;
  byteLength: number;
}
interface GlbMaterial {
  pbrMetallicRoughness?: { baseColorTexture?: { index: number } };
  extensions?: { KHR_materials_unlit?: Record<string, never> };
}
interface GlbJson {
  extensionsUsed?: string[];
  meshes: { primitives: { attributes: { POSITION: number }; indices: number }[] }[];
  materials: GlbMaterial[];
  accessors: GlbAccessor[];
  bufferViews: GlbBufferView[];
}

const GLB_TYPE_COMPONENT_COUNT: Record<GlbAccessor['type'], number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
};

function readGlbAccessor(
  json: GlbJson,
  binChunk: Buffer,
  accessorIndex: number,
): Float32Array | Uint32Array | Uint16Array {
  const accessor = json.accessors[accessorIndex];
  if (!accessor) throw new Error(`GLB accessor ${accessorIndex} not found.`);
  const bufferView = json.bufferViews[accessor.bufferView];
  if (!bufferView) throw new Error(`GLB bufferView ${accessor.bufferView} not found.`);
  const byteOffset = bufferView.byteOffset ?? 0;
  const length = accessor.count * (GLB_TYPE_COMPONENT_COUNT[accessor.type] ?? 1);
  const start = binChunk.byteOffset + byteOffset;

  if (accessor.componentType === GLB_COMPONENT_TYPE_FLOAT) {
    return new Float32Array(binChunk.buffer, start, length);
  }
  if (accessor.componentType === GLB_COMPONENT_TYPE_UINT32) {
    return new Uint32Array(binChunk.buffer, start, length);
  }
  if (accessor.componentType === GLB_COMPONENT_TYPE_UINT16) {
    return new Uint16Array(binChunk.buffer, start, length);
  }
  throw new Error(`Unsupported GLB accessor componentType ${accessor.componentType}.`);
}

interface GlbFixture {
  group: Group;
  hasBaseColorTexture: boolean;
  isKhrMaterialsUnlit: boolean;
}

/** Parses the GLB container (12-byte header + JSON chunk + BIN chunk) and builds a real
 * THREE.Group/Mesh from the POSITION/indices accessors, with a stand-in MeshBasicMaterial
 * carrying a `.map` iff the glTF material JSON declares a baseColorTexture - mirroring what
 * GLTFLoader's KHR_materials_unlit extension handler would have produced for this fixture. */
function readGlbFixture(filePath: string): GlbFixture {
  const file = readFileSync(filePath);
  let offset = 12; // skip magic + version + total length
  const jsonChunkLength = file.readUInt32LE(offset);
  offset += 8; // chunk length + chunk type ("JSON")
  const jsonChunk = file.subarray(offset, offset + jsonChunkLength);
  offset += jsonChunkLength;
  const json = JSON.parse(jsonChunk.toString('utf8')) as GlbJson;

  const binChunkLength = file.readUInt32LE(offset);
  offset += 8; // chunk length + chunk type ("BIN\0")
  const binChunk = file.subarray(offset, offset + binChunkLength);

  const mesh = json.meshes[0];
  const primitive = mesh?.primitives[0];
  if (!primitive) throw new Error(`${filePath}: no mesh primitive found.`);

  const positions = readGlbAccessor(json, binChunk, primitive.attributes.POSITION);
  const rawIndices = readGlbAccessor(json, binChunk, primitive.indices);
  const indices = rawIndices instanceof Uint32Array ? rawIndices : new Uint32Array(rawIndices);

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(new BufferAttribute(indices, 1));

  const material = json.materials[0];
  const hasBaseColorTexture = material?.pbrMetallicRoughness?.baseColorTexture !== undefined;
  const isKhrMaterialsUnlit =
    (json.extensionsUsed?.includes('KHR_materials_unlit') ?? false) &&
    material?.extensions?.KHR_materials_unlit !== undefined;

  const threeMesh = new Mesh(
    geometry,
    hasBaseColorTexture ? new MeshBasicMaterial({ map: new Texture() }) : undefined,
  );
  const group = new Group();
  group.name = 'scan-root';
  group.add(threeMesh);

  return { group, hasBaseColorTexture, isKhrMaterialsUnlit };
}

// ---------------------------------------------------------------------------------------
// `assignScanMaterials`'s matcap branch calls `new TextureLoader().load(...)`, which reaches
// `document.createElementNS` (three's `ImageLoader`). Stub just enough of `document` for the
// synchronous `Texture` handle to be constructed; the (never-fired) image load itself is
// irrelevant to what this suite asserts (the render-mode string, not pixel data).
// ---------------------------------------------------------------------------------------

interface StubImageElement {
  addEventListener(type: string, cb: () => void): void;
  removeEventListener(type: string, cb: () => void): void;
  src: string;
  style: Record<string, unknown>;
}

let originalDocument: Document | undefined;

beforeAll(() => {
  originalDocument = globalThis.document;
  globalThis.document = {
    createElementNS: (): StubImageElement => ({
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      src: '',
      style: {},
    }),
  } as unknown as Document;
});

afterAll(() => {
  globalThis.document = originalDocument as Document;
});

// ---------------------------------------------------------------------------------------
// GLB - room-textured-e2e.glb: meters, Y-up, KHR_materials_unlit + baseColorTexture.
// ---------------------------------------------------------------------------------------

describe('glb fixture (room-textured-e2e.glb)', () => {
  const manifestEntry = getFixture('glb-e2e');
  const fixture = readGlbFixture(fixturePath(manifestEntry.filename));

  it('trusts declared Y-up meters unconditionally, at high confidence', () => {
    const result = glbUnitScale();
    expect(result.unitScale).toBe(manifestEntry.expected.unitScale);
    expect(result.unitConfidence).toBe(manifestEntry.expected.unitConfidence);
  });

  it('raw bbox matches the authored room dimensions exactly (meters, no scale applied)', () => {
    const rawBbox = new Box3().setFromObject(fixture.group);
    expect(rawBbox.max.x - rawBbox.min.x).toBeCloseTo(manifest.room.widthMeters, 6);
    expect(rawBbox.max.y - rawBbox.min.y).toBeCloseTo(manifest.room.heightMeters, 6);
    expect(rawBbox.max.z - rawBbox.min.z).toBeCloseTo(manifest.room.depthMeters, 6);
  });

  it('skips up-axis detection (trustYUp) and floors/centers the room correctly', () => {
    const orient = orientScan(fixture.group, true);
    expect(orient.upCorrection).toBe('none');
    expect(orient.floorY).toBeCloseTo(0, 1);
    expect(orient.centerXZ[0]).toBeCloseTo(manifest.room.widthMeters / 2, 1);
    expect(orient.centerXZ[1]).toBeCloseTo(manifest.room.depthMeters / 2, 1);
  });

  it('declares KHR_materials_unlit + a baseColorTexture, and gets the unlit-textured render mode', () => {
    expect(fixture.isKhrMaterialsUnlit).toBe(true);
    expect(fixture.hasBaseColorTexture).toBe(true);
    const materialResult = assignScanMaterials(fixture.group);
    expect(materialResult.renderMode).toBe('unlit-textured');
    expect(materialResult.hasTextures).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------
// PLY mesh - room-vertexcolor-zup-mm-e2e.ply: Z-up, millimeters, per-face vertex colors.
// ---------------------------------------------------------------------------------------

describe('ply-mesh fixture (room-vertexcolor-zup-mm-e2e.ply)', () => {
  const manifestEntry = getFixture('ply-mesh-e2e');
  const buffers = parseFixtureBuffers(fixturePath(manifestEntry.filename), 'ply');
  const hygiene = runPlyHygiene(buffers);

  it('is recognized as a mesh (has a face index), not a point cloud', () => {
    expect(hygiene.isPointCloud).toBe(false);
  });

  it('lands the raw bbox in the plausible range only at unitScale 0.001 (mm-authored)', () => {
    const rawBbox = new Box3().setFromObject(hygiene.group);
    const result = inferUnitScale(maxDimOf(rawBbox));
    expect(result.unitScale).toBe(manifestEntry.expected.unitScale);
  });

  // 'high' confidence is reserved for GLB only (spec-guaranteed meters). PLY/STL cap at 'medium'
  // even when exactly one candidate scale lands the bbox in the plausible range, since it is
  // still an inference about an unknown unit, not a certainty - the app deliberately never
  // waives the calibration nudge for non-GLB formats. This is the correct, intended behavior.
  it('caps confidence at medium for this unambiguous single-candidate match (non-GLB format)', () => {
    const rawBbox = new Box3().setFromObject(hygiene.group);
    const result = inferUnitScale(maxDimOf(rawBbox));
    expect(result.unitConfidence).toBe(manifestEntry.expected.unitConfidence);
    expect(result.unitConfidence).toBe('medium');
  });

  // orient.ts's detectUpAxis() buckets sampled triangles by (dominant normal axis, sign,
  // quantized position along that axis) and votes on the single largest bucket's area, not a
  // whole-axis sum - so the floor (this room's single largest flat surface) wins the vote even
  // though its two largest walls collectively out-area it. This room has no ceiling and is
  // authored Z-up, matching the manifest's -90deg X up-correction expectation.
  it('detects the -90deg X up-correction for this Z-up file (manifest-verified)', () => {
    const orient = orientScan(hygiene.group, false);
    expect(orient.upCorrection).toBe('z-to-y');
  });

  it('linearizes the known floor sRGB color to the manifest-recorded linear value', () => {
    let mesh: Mesh | undefined;
    hygiene.group.traverse((obj) => {
      if (obj instanceof Mesh) mesh = obj;
    });
    if (!mesh) throw new Error('expected a Mesh child on the PLY-mesh hygiene group.');
    const colorAttr = mesh.geometry.getAttribute('color');
    if (!colorAttr) throw new Error('expected a color attribute after PLY hygiene.');
    const reference = manifestEntry.vertexColorReference;
    if (!reference) throw new Error('manifest fixture is missing vertexColorReference.');

    // Vertex 0 belongs to the floor face: buildRoomMesh() emits faces in roomFaces() order and
    // floor is first, so the mesh's very first vertices are floor vertices (confirmed against
    // the fixture generator source).
    expect(colorAttr.getX(0)).toBeCloseTo(reference.linear[0], 5);
    expect(colorAttr.getY(0)).toBeCloseTo(reference.linear[1], 5);
    expect(colorAttr.getZ(0)).toBeCloseTo(reference.linear[2], 5);
  });

  it('assigns the unlit-vertex-color render mode (vertex colors, no texture)', () => {
    const materialResult = assignScanMaterials(hygiene.group);
    expect(materialResult.renderMode).toBe('unlit-vertex-color');
    expect(materialResult.hasVertexColors).toBe(true);
    expect(materialResult.hasTextures).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------
// PLY point cloud - room-points-yup-m-e2e.ply: meters, Y-up, no face indices.
// ---------------------------------------------------------------------------------------

describe('ply-points fixture (room-points-yup-m-e2e.ply)', () => {
  const manifestEntry = getFixture('ply-points-e2e');
  const buffers = parseFixtureBuffers(fixturePath(manifestEntry.filename), 'ply');
  const hygiene = runPlyHygiene(buffers);

  it('is recognized as a point cloud (no face index)', () => {
    expect(hygiene.isPointCloud).toBe(true);
  });

  it('lands the raw bbox in the plausible range only at unitScale 1 (meters-authored)', () => {
    const rawBbox = new Box3().setFromObject(hygiene.group);
    const result = inferUnitScale(maxDimOf(rawBbox));
    expect(result.unitScale).toBe(manifestEntry.expected.unitScale);
  });

  // Same non-GLB confidence ceiling as the ply-mesh fixture above: inferUnitScale() never returns
  // 'high' for a non-GLB format, even with an unambiguous single-candidate match - by design.
  it('caps confidence at medium for this unambiguous single-candidate match (non-GLB format)', () => {
    const rawBbox = new Box3().setFromObject(hygiene.group);
    const result = inferUnitScale(maxDimOf(rawBbox));
    expect(result.unitConfidence).toBe(manifestEntry.expected.unitConfidence);
    expect(result.unitConfidence).toBe('medium');
  });

  it('skips up-axis correction (no faces to histogram) and floors/centers correctly via the point-sample fallback', () => {
    const orient = orientScan(hygiene.group, false);
    expect(orient.upCorrection).toBe(
      manifestEntry.expected.upCorrection === null ? 'none' : 'z-to-y',
    );
    expect(orient.floorY).toBeCloseTo(0, 1);
    expect(orient.centerXZ[0]).toBeCloseTo(manifest.room.widthMeters / 2, 1);
    expect(orient.centerXZ[1]).toBeCloseTo(manifest.room.depthMeters / 2, 1);
  });

  it('assigns the points render mode with the default 8mm point size', () => {
    const materialResult = assignScanMaterials(hygiene.group);
    expect(materialResult.renderMode).toBe('points');
    expect(materialResult.pointSize).toBe(0.008);
  });
});

// ---------------------------------------------------------------------------------------
// STL - room-ambiguous-units-e2e.stl: decimeters (not a candidate scale), no color.
// ---------------------------------------------------------------------------------------

describe('stl fixture (room-ambiguous-units-e2e.stl)', () => {
  const manifestEntry = getFixture('stl-e2e');
  const buffers = parseFixtureBuffers(fixturePath(manifestEntry.filename), 'stl');
  const hygiene = runStlHygiene(buffers);

  it('never lands any candidate scale in the plausible range, forcing low confidence', () => {
    const rawBbox = new Box3().setFromObject(hygiene.group);
    const result = inferUnitScale(maxDimOf(rawBbox));
    expect(result.unitConfidence).toBe(manifestEntry.expected.unitConfidence);
    expect(result.unitConfidence).toBe('low');
  });

  // KNOWN MANIFEST/PIPELINE MISMATCH (not fixed here - see QA report): the fixtures engineer's
  // comment assumed the low-confidence fallback defaults to unitScale 1, but units.ts actually
  // searches ALL candidate scales for the one closest to the 5m "preferred" reference. For this
  // fixture's raw max dimension (40 raw units), that is scale 0.0254 (-> 1.016m, distance ~3.98
  // from 5m) not scale 1 (-> 40m, distance 35 from 5m).
  it.fails('[KNOWN MISMATCH] manifest documents the low-confidence fallback as unitScale 1', () => {
    const rawBbox = new Box3().setFromObject(hygiene.group);
    const result = inferUnitScale(maxDimOf(rawBbox));
    expect(result.unitScale).toBe(manifestEntry.expected.unitScale);
  });

  it('documents the actual current fallback scale (0.0254, not 1) for this fixture', () => {
    const rawBbox = new Box3().setFromObject(hygiene.group);
    const result = inferUnitScale(maxDimOf(rawBbox));
    expect(result.unitScale).toBeCloseTo(0.0254, 6);
  });

  // Same fix as the ply-mesh fixture's up-axis assertion above (detectUpAxis now votes on the
  // single largest flat-surface bucket, not a whole-axis area sum): this file is genuinely
  // already Y-up (STL_RAW_SCALE only scales magnitude, never rotates), and its floor is the
  // single largest flat surface, so no up-correction should fire.
  it('detects no up-correction for this genuinely Y-up file (manifest-verified)', () => {
    const orient = orientScan(hygiene.group, false);
    expect(orient.upCorrection).toBe('none');
  });

  it('assigns the matcap render mode (colorless mesh, no vertex colors or texture)', () => {
    const materialResult = assignScanMaterials(hygiene.group);
    expect(materialResult.renderMode).toBe('matcap');
    expect(materialResult.hasVertexColors).toBe(false);
    expect(materialResult.hasTextures).toBe(false);
  });
});
