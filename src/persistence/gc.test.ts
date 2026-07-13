import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sha256Hex } from '@/core/hash';
import type { AssetObject, Dims, ScanInfo, SceneDoc } from '@/core/types';
import { confirmUpload } from '@/library/importUpload';
import { getAssetBlob, putAssetBlob } from './assetBlobs';
import { _resetDbForTests, DB_NAME, getDb } from './db';
import { sweepOrphanedAssets } from './gc';
import { createProject, deleteProject, saveProject } from './projects';
import { listUploadedAssets, recordUploadedAsset } from './uploadedAssets';

function emptyScene(): SceneDoc {
  return { schemaVersion: 1, scan: null, objects: [], measurements: [], camera: null };
}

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

function makeAssetObject(
  hash: string,
  dims: Dims = { width: 1, depth: 1, height: 1 },
): AssetObject {
  return {
    id: 'obj-1',
    name: 'Sofa',
    kind: 'asset',
    assetRef: { source: 'idb', hash },
    dims,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    mount: 'floor',
    visible: true,
  };
}

async function blobExists(hash: string): Promise<boolean> {
  return (await getAssetBlob(hash)) !== undefined;
}

beforeEach(async () => {
  await _resetDbForTests();
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
});

afterEach(async () => {
  await _resetDbForTests();
});

describe('sweepOrphanedAssets (real idb instance)', () => {
  it('keeps a blob referenced by a project scan', async () => {
    await putAssetBlob('scan-hash', new Blob(['scan bytes']));
    const meta = await createProject('Kitchen', emptyScene());
    await saveProject(meta.id, { ...emptyScene(), scan: makeScanInfo('scan-hash') });

    const result = await sweepOrphanedAssets();

    expect(result.swept).toBe(0);
    expect(await blobExists('scan-hash')).toBe(true);
  });

  it('keeps a blob referenced by a placed asset object', async () => {
    await putAssetBlob('placed-hash', new Blob(['furniture bytes']));
    const meta = await createProject('Living room', emptyScene());
    await saveProject(meta.id, { ...emptyScene(), objects: [makeAssetObject('placed-hash')] });

    const result = await sweepOrphanedAssets();

    expect(result.swept).toBe(0);
    expect(await blobExists('placed-hash')).toBe(true);
  });

  it('keeps a blob that is only in uploadedAssets (never placed in any scene)', async () => {
    await putAssetBlob('uploaded-only-hash', new Blob(['uploaded bytes']));
    await recordUploadedAsset({
      hash: 'uploaded-only-hash',
      name: 'Desk',
      dims: { width: 1, depth: 1, height: 1 },
    });

    const result = await sweepOrphanedAssets();

    expect(result.swept).toBe(0);
    expect(await blobExists('uploaded-only-hash')).toBe(true);
    expect(await listUploadedAssets()).toHaveLength(1);
  });

  it('deletes a blob referenced by nothing', async () => {
    await putAssetBlob('orphan-hash', new Blob(['orphan bytes']));

    const result = await sweepOrphanedAssets();

    expect(result.swept).toBe(1);
    expect(await blobExists('orphan-hash')).toBe(false);
  });

  it("reclaims a deleted project's now-unreferenced assets", async () => {
    await putAssetBlob('to-be-orphaned-hash', new Blob(['scan bytes']));
    const meta = await createProject('Temp project', emptyScene());
    await saveProject(meta.id, { ...emptyScene(), scan: makeScanInfo('to-be-orphaned-hash') });

    // Still referenced while the project exists.
    expect((await sweepOrphanedAssets()).swept).toBe(0);
    expect(await blobExists('to-be-orphaned-hash')).toBe(true);

    await deleteProject(meta.id);

    const result = await sweepOrphanedAssets();
    expect(result.swept).toBe(1);
    expect(await blobExists('to-be-orphaned-hash')).toBe(false);
  });

  it('a blob shared between two projects survives deleting only one of them', async () => {
    await putAssetBlob('shared-hash', new Blob(['shared bytes']));
    const a = await createProject('A', emptyScene());
    const b = await createProject('B', emptyScene());
    await saveProject(a.id, { ...emptyScene(), objects: [makeAssetObject('shared-hash')] });
    await saveProject(b.id, { ...emptyScene(), objects: [makeAssetObject('shared-hash')] });

    await deleteProject(a.id);
    const result = await sweepOrphanedAssets();

    expect(result.swept).toBe(0);
    expect(await blobExists('shared-hash')).toBe(true);
  });

  it('running the sweep twice with no new orphans deletes nothing the second time', async () => {
    await putAssetBlob('orphan-hash', new Blob(['orphan bytes']));
    await sweepOrphanedAssets();

    const second = await sweepOrphanedAssets();
    expect(second.swept).toBe(0);
  });
});

// P5 gate coverage ("orphan sweep reclaims assets" - see the plan's Build order): the tests
// above hand-build their scene/blob fixtures directly. These two go through the REAL upload
// pipeline (`library/importUpload.ts`'s `confirmUpload`, the exact function
// `ui/UploadDimsDialog.tsx` calls) instead, to pin down what actually happens to an uploaded
// furniture asset once the one project it was placed in is deleted.
//
// SEAM/UI GAP NOTE, and why this lives in vitest rather than e2e: there is no "delete project"
// affordance anywhere in the UI yet (confirmed: `ui/TopBar.tsx`'s ProjectMenu only has New/Open,
// no Delete - `persistence/projects.ts`'s `deleteProject` has no caller in `state/store.ts`),
// and no `window.__shelves` seam for reading idb blob existence (this task's brief explicitly
// scopes adding one to the rendering/interaction engineers' territory, not ours). Driving
// "delete project" from e2e would mean reaching for the same store-import-fallback pattern
// `e2e/persistence.spec.ts` already uses for undo/redo, except doubled up (there isn't even a
// store method - `deleteProject` is a bare persistence-layer function) - at that point the
// "real user pointer events" value of an e2e spec is gone and a direct persistence-layer test
// like this one is both more honest about what's being exercised and immune to the flakiness
// budget a `page.reload()` + fire-and-forget sweep race would otherwise carry (see
// `persistence/bootstrap.ts`'s `run()` - `sweepOrphanedAssets()` is deliberately
// fire-and-forget after boot, with no seam to await its completion).
describe('sweepOrphanedAssets integration with the real upload pipeline (library/importUpload.ts)', () => {
  it('an uploaded, placed asset SURVIVES its project being deleted - "Your models" is a global library reference, not scoped to any one project', async () => {
    const file = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], 'chair.glb', {
      type: 'model/gltf-binary',
    });
    const rawDims: Dims = { width: 1, depth: 1, height: 2 }; // raw, file-unit bbox
    const hash = await sha256Hex(file);

    const { dims } = await confirmUpload(file, hash, 'My Chair', rawDims, 'height', 0.9);
    expect(await blobExists(hash)).toBe(true);
    expect(await listUploadedAssets()).toHaveLength(1);

    const meta = await createProject('Room with a chair', emptyScene());
    await saveProject(meta.id, { ...emptyScene(), objects: [makeAssetObject(hash, dims)] });

    // Deleting the project alone must NOT orphan the blob: `uploadedAssets.ts`'s row is itself
    // a live reference regardless of placement (see that module's header comment - "an
    // uploaded-but-never-placed asset must survive orphan collection"), exactly like the
    // curated library never gets swept just because nothing currently has it placed. This is
    // deliberate, documented design, confirmed here against the REAL upload pipeline output
    // shape (not just a hand-built scene/blob pair), not a bug.
    await deleteProject(meta.id);
    const result = await sweepOrphanedAssets();

    expect(result.swept).toBe(0);
    expect(await blobExists(hash)).toBe(true);
    expect(await listUploadedAssets()).toHaveLength(1);
  });

  it('an uploaded asset becomes reclaimable once it has truly zero references (every project AND the uploadedAssets catalog row)', async () => {
    // There is no "remove from Your models" action anywhere yet (no such function in
    // `uploadedAssets.ts`, no such button in `ui/CatalogDrawer.tsx`) - the direct `db.delete`
    // below simulates what that future action would do, so this test pins down that the sweep
    // DOES correctly reclaim an upload once it's genuinely unreferenced, rather than leaving
    // that boundary case (does an uploaded asset EVER actually get swept) unverified.
    const file = new File([new Uint8Array([9, 10, 11, 12, 13, 14, 15, 16])], 'lamp.glb', {
      type: 'model/gltf-binary',
    });
    const rawDims: Dims = { width: 0.3, depth: 0.3, height: 1.5 };
    const hash = await sha256Hex(file);
    const { dims } = await confirmUpload(file, hash, 'My Lamp', rawDims, 'height', 1.5);

    const meta = await createProject('Room with a lamp', emptyScene());
    await saveProject(meta.id, { ...emptyScene(), objects: [makeAssetObject(hash, dims)] });
    await deleteProject(meta.id);

    const db = await getDb();
    await db.delete('uploadedAssets', hash);

    const result = await sweepOrphanedAssets();
    expect(result.swept).toBe(1);
    expect(await blobExists(hash)).toBe(false);
    expect(await listUploadedAssets()).toHaveLength(0);
  });
});
