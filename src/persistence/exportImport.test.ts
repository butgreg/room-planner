// `.shelves` export/import round-trip coverage (P6, against a real idb instance - same
// `fake-indexeddb` setup `gc.test.ts`/`autosave.test.ts` already use).
//
// `state/store.ts`'s `openProject` (which `importProject` calls at the end - see that module's
// header comment) rebuilds the scan's THREE representation via `scan/pipeline/ingest.ts`'s
// `restoreScan`, which needs browser-only GLB/PLY/STL parsing (confirmed Node-unsafe by
// `scan/pipeline/ingest.test.ts`'s own header comment). That parsing is irrelevant to this
// module's job (asset ref resolution + idb writes + the schema gate), so it's mocked here the
// same way `library/assets.test.ts` mocks `parseGlb` to isolate registry logic from glTF parsing.

import { strToU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '@/core/hash';
import type { AssetObject, CameraState, Dims, Measurement, ScanInfo, SceneDoc } from '@/core/types';
import { CURATED_LIBRARY } from '@/library/manifest';
import { useStore } from '@/state/store';
import { getAssetBlob, putAssetBlob } from './assetBlobs';
import { _resetDbForTests, DB_NAME, getDb } from './db';
import { ARCHIVE_VERSION, exportProject, importProject } from './exportImport';
import { createProject, loadProject } from './projects';

const { restoreScanMock } = vi.hoisted(() => ({ restoreScanMock: vi.fn() }));
vi.mock('@/scan/pipeline/ingest', () => ({
  ingestScanFile: vi.fn(),
  restoreScan: restoreScanMock,
}));

function makeScanInfo(assetId: string): ScanInfo {
  return {
    assetId,
    fileName: 'room.glb',
    format: 'glb',
    renderMode: 'unlit-textured',
    stats: {
      triangles: 10,
      vertices: 10,
      meshCount: 1,
      hasVertexColors: false,
      hasTextures: true,
      bboxLocal: { min: [0, 0, 0], max: [1, 1, 1] },
    },
    normalization: {
      upCorrection: 'none',
      unitScale: 1,
      unitConfidence: 'high',
      floorY: 0,
      centerXZ: [0, 0],
    },
    decimated: false,
    bvhReady: true,
  };
}

function makeAssetObject(id: string, assetRef: AssetObject['assetRef'], dims: Dims): AssetObject {
  return {
    id,
    name: `Asset ${id}`,
    kind: 'asset',
    assetRef,
    dims,
    transform: { position: [1, 0, 2], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    mount: 'floor',
    visible: true,
  };
}

function makeMeasurement(): Measurement {
  return { id: 'm1', name: 'Doorway', a: [0, 0, 0], b: [0.9, 0, 0], createdAt: 1234 };
}

function makeCamera(): CameraState {
  return { position: [3, 2, 4], target: [0, 0, 0] };
}

/** Mirrors `library/assets.ts`'s `buildCuratedTemplate`/`exportImport.ts`'s
 * `fetchCuratedGlbBlob`: content is deterministic per URL, so the same curated id always hashes
 * to the same value across an export and a later import within one test process. */
function stubCuratedFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      arrayBuffer: async () => strToU8(`glb-bytes:${url}`).buffer,
    })),
  );
}

async function deleteAssetBlob(hash: string): Promise<void> {
  const db = await getDb();
  await db.delete('assets', hash);
}

beforeEach(async () => {
  restoreScanMock.mockReset();
  restoreScanMock.mockResolvedValue({ scanId: 'mock-scan-id' });
  stubCuratedFetch();
  await _resetDbForTests();
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await _resetDbForTests();
});

const sofaEntry = CURATED_LIBRARY.find((e) => e.id === 'sofa');
if (!sofaEntry) throw new Error('test fixture assumes CURATED_LIBRARY has a "sofa" entry');
const bedEntry = CURATED_LIBRARY.find((e) => e.id === 'bed');
if (!bedEntry) throw new Error('test fixture assumes CURATED_LIBRARY has a "bed" entry');

describe('exportProject / importProject (.shelves archive, real idb instance)', () => {
  it('round-trips a scan + a curated-asset object + an idb-uploaded asset + measurements + camera', async () => {
    const scanHash = 'scan-hash-1';
    const idbAssetHash = 'idb-asset-hash-1';
    await putAssetBlob(scanHash, new Blob(['scan bytes']));
    await putAssetBlob(idbAssetHash, new Blob(['uploaded furniture bytes']));

    const originalScene: SceneDoc = {
      schemaVersion: 1,
      scan: makeScanInfo(scanHash),
      objects: [
        makeAssetObject('curated-1', { source: 'curated', id: 'sofa' }, sofaEntry.dims),
        makeAssetObject(
          'idb-1',
          { source: 'idb', hash: idbAssetHash },
          {
            width: 0.6,
            depth: 0.4,
            height: 1.2,
          },
        ),
      ],
      measurements: [makeMeasurement()],
      camera: makeCamera(),
    };
    const sourceMeta = await createProject('Source project', originalScene);

    const archiveBlob = await exportProject(sourceMeta.id);

    // Prove the archive is genuinely self-contained: drop the source blobs from idb before
    // importing, so a successful import can only be reading bytes embedded in the archive, not
    // coincidentally reusing blobs still sitting in the same idb instance.
    await deleteAssetBlob(scanHash);
    await deleteAssetBlob(idbAssetHash);

    const file = new File([archiveBlob], 'my-room.shelves', { type: 'application/zip' });
    const { projectId } = await importProject(file);

    expect(projectId).not.toBe(sourceMeta.id);

    const reloaded = await loadProject(projectId);
    if (!reloaded) throw new Error('expected the imported project to be loadable');

    // scan: same content hash (assetId is never rewritten), and its blob was re-ingested into
    // idb from the archive under that same hash.
    expect(reloaded.scene.scan).toEqual(originalScene.scan);
    expect(await getAssetBlob(scanHash)).toBeInstanceOf(Blob);

    // curated object: dims matched the manifest within tolerance, so the ref is trusted as-is -
    // no idb write for it at all.
    const curatedObj = reloaded.scene.objects.find((o) => o.id === 'curated-1');
    expect(curatedObj?.kind).toBe('asset');
    expect((curatedObj as AssetObject).assetRef).toEqual({ source: 'curated', id: 'sofa' });

    // idb-sourced object: blob re-ingested from the archive under its original hash.
    const idbObj = reloaded.scene.objects.find((o) => o.id === 'idb-1');
    expect((idbObj as AssetObject).assetRef).toEqual({ source: 'idb', hash: idbAssetHash });
    expect(await getAssetBlob(idbAssetHash)).toBeInstanceOf(Blob);

    expect(reloaded.scene.measurements).toEqual(originalScene.measurements);
    expect(reloaded.scene.camera).toEqual(originalScene.camera);

    // importProject also switches the live store to the new project via `openProject`.
    expect(useStore.getState().project.projectId).toBe(projectId);
  });

  it('falls through to the embedded blob when a curated object`s cached dims have drifted beyond 2%', async () => {
    const driftedDims: Dims = { ...bedEntry.dims, width: bedEntry.dims.width * 1.1 }; // 10% off
    const originalScene: SceneDoc = {
      schemaVersion: 1,
      scan: null,
      objects: [makeAssetObject('drifted-1', { source: 'curated', id: 'bed' }, driftedDims)],
      measurements: [],
      camera: null,
    };
    const sourceMeta = await createProject('Drifted source', originalScene);

    const archiveBlob = await exportProject(sourceMeta.id);
    const file = new File([archiveBlob], 'drifted.shelves', { type: 'application/zip' });
    const { projectId } = await importProject(file);

    const reloaded = await loadProject(projectId);
    if (!reloaded) throw new Error('expected the imported project to be loadable');

    const obj = reloaded.scene.objects[0] as AssetObject;
    expect(obj.assetRef.source).toBe('idb');
    if (obj.assetRef.source !== 'idb') throw new Error('unreachable');

    // The embedded blob's bytes are exactly what the (stubbed) fetch of the curated GLB
    // returned at export time, hashed the same way `core/hash.ts`'s `sha256Hex` always hashes.
    const expectedHash = await sha256Hex(new Blob([strToU8(`glb-bytes:${bedEntry.glbPath}`)]));
    expect(obj.assetRef.hash).toBe(expectedHash);
    expect(await getAssetBlob(expectedHash)).toBeInstanceOf(Blob);

    // The object's own cached dims are untouched by the resolution decision - only the ref
    // changes.
    expect(obj.dims).toEqual(driftedDims);
  });

  it('throws a clear error on an unrecognized archiveVersion, never silently coercing it', async () => {
    const originalScene: SceneDoc = {
      schemaVersion: 1,
      scan: null,
      objects: [],
      measurements: [],
      camera: null,
    };
    const sourceMeta = await createProject('Version test', originalScene);
    const archiveBlob = await exportProject(sourceMeta.id);

    const text = await archiveBlob.text();
    // Corrupting the raw zip bytes is unnecessary - simplest reliable way to construct an
    // otherwise-well-formed archive with a future/unknown archiveVersion is to re-export via the
    // real zip machinery this module already exercises. Since exportProject always writes
    // ARCHIVE_VERSION, splice a bumped manifest.json in via a quick unzip/rezip using the same
    // `fflate` API the module itself uses - reusing an intentionally-not-a-full-mock approach
    // keeps this test honest about what `importProject` actually parses.
    expect(text.length).toBeGreaterThan(0); // sanity: exportProject produced real bytes

    const { unzipSync, zipSync, strFromU8, strToU8: encode } = await import('fflate');
    const archive = unzipSync(new Uint8Array(await archiveBlob.arrayBuffer()));
    const manifestBytes = archive['manifest.json'];
    if (!manifestBytes) throw new Error('expected exportProject to write manifest.json');
    const manifest = JSON.parse(strFromU8(manifestBytes));
    manifest.archiveVersion = ARCHIVE_VERSION + 1;
    archive['manifest.json'] = encode(JSON.stringify(manifest));
    const bumpedZip = zipSync(archive);

    const file = new File([bumpedZip], 'future.shelves', { type: 'application/zip' });
    await expect(importProject(file)).rejects.toThrow(/archiveVersion/i);
  });
});
