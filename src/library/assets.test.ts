// Registry-lifecycle regression coverage for library/assets.ts's refcounted template cache (see
// that module's header for the full design rationale: THREE.Object3D.clone() is shallow, so every
// placed instance of the same curated/uploaded asset must share one parsed template's
// geometry/material references, and disposal must only fire once the LAST live clone is released).
//
// GLTFLoader.parseAsync isn't Node-runnable (needs `self`/`document`, confirmed by
// scan/pipeline/ingest.test.ts's header comment), so `@/scan/loaders/gltf`'s `parseGlb` is mocked
// here to hand back a plain, real THREE.Group/Mesh/BufferGeometry/MeshStandardMaterial - this
// keeps the test focused on the registry's own refcounting logic (per the task brief), not on
// glTF parsing, which the ingest suite and `scripts/check-manifest.ts` already cover elsewhere.

import { BufferAttribute, BufferGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetRef } from '@/core/types';
import { acquireAsset, releaseAsset } from './assets';

const { parseGlbMock, getAssetBlobMock, listUploadedAssetsMock } = vi.hoisted(() => ({
  parseGlbMock: vi.fn(),
  getAssetBlobMock: vi.fn(),
  listUploadedAssetsMock: vi.fn(),
}));

vi.mock('@/scan/loaders/gltf', () => ({ parseGlb: parseGlbMock }));
vi.mock('@/persistence/assetBlobs', () => ({ getAssetBlob: getAssetBlobMock }));
vi.mock('@/persistence/uploadedAssets', () => ({ listUploadedAssets: listUploadedAssetsMock }));
vi.mock('./manifest', () => ({
  CURATED_LIBRARY: [
    {
      id: 'test-sofa',
      label: 'Test Sofa',
      category: 'furniture',
      dims: { width: 1, depth: 1, height: 1 },
      glbPath: '/fake/test-sofa.glb',
    },
  ],
}));

function buildFakeTemplateGroup(): Group {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
  );
  const material = new MeshStandardMaterial({ color: 0x888888 });
  const mesh = new Mesh(geometry, material);
  const group = new Group();
  group.name = 'template-root';
  group.add(mesh);
  return group;
}

function firstMeshOf(group: Group): Mesh<BufferGeometry, MeshStandardMaterial> {
  const mesh = group.children[0];
  if (!(mesh instanceof Mesh)) throw new Error('expected the template clone to have a Mesh child.');
  return mesh as Mesh<BufferGeometry, MeshStandardMaterial>;
}

const curatedRef: AssetRef = { source: 'curated', id: 'test-sofa' };

describe('library/assets.ts - refcounted template registry', () => {
  beforeEach(() => {
    parseGlbMock.mockReset();
    getAssetBlobMock.mockReset();
    listUploadedAssetsMock.mockReset();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        statusText: 'OK',
        arrayBuffer: async () => new ArrayBuffer(0),
      })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('acquiring the same curated ref twice returns distinct clones sharing the underlying geometry/material', async () => {
    parseGlbMock.mockImplementation(async () => ({ scene: buildFakeTemplateGroup() }));

    const cloneA = await acquireAsset(curatedRef);
    const cloneB = await acquireAsset(curatedRef);

    expect(cloneA).not.toBe(cloneB);
    const meshA = firstMeshOf(cloneA);
    const meshB = firstMeshOf(cloneB);
    expect(meshA.geometry).toBe(meshB.geometry);
    expect(meshA.material).toBe(meshB.material);

    // The template was parsed once and cached - not reparsed for the second acquire.
    expect(parseGlbMock).toHaveBeenCalledTimes(1);

    releaseAsset(curatedRef);
    releaseAsset(curatedRef);
  });

  it('does not dispose while a second live reference still holds the template', async () => {
    parseGlbMock.mockImplementation(async () => ({ scene: buildFakeTemplateGroup() }));

    const cloneA = await acquireAsset(curatedRef);
    await acquireAsset(curatedRef); // second live reference

    const meshA = firstMeshOf(cloneA);
    let geometryDisposed = false;
    meshA.geometry.addEventListener('dispose', () => {
      geometryDisposed = true;
    });

    releaseAsset(curatedRef); // refCount 2 -> 1
    await Promise.resolve();
    await Promise.resolve();

    expect(geometryDisposed).toBe(false);

    releaseAsset(curatedRef); // balance refcount back to 0 for test isolation
  });

  it('disposes geometry and materials once the last reference is released', async () => {
    parseGlbMock.mockImplementation(async () => ({ scene: buildFakeTemplateGroup() }));

    const clone = await acquireAsset(curatedRef);
    const mesh = firstMeshOf(clone);

    let geometryDisposed = false;
    mesh.geometry.addEventListener('dispose', () => {
      geometryDisposed = true;
    });
    let materialDisposed = false;
    mesh.material.addEventListener('dispose', () => {
      materialDisposed = true;
    });

    releaseAsset(curatedRef); // refCount 1 -> 0
    // Disposal runs inside a `.then()` on the already-resolved template promise - flush it.
    await Promise.resolve();
    await Promise.resolve();

    expect(geometryDisposed).toBe(true);
    expect(materialDisposed).toBe(true);
  });

  it('rejects cleanly for an unknown curated asset id', async () => {
    await expect(acquireAsset({ source: 'curated', id: 'does-not-exist' })).rejects.toThrow(
      /unknown curated library asset id/i,
    );
  });

  it('rejects cleanly for a missing idb blob', async () => {
    getAssetBlobMock.mockResolvedValue(undefined);
    await expect(acquireAsset({ source: 'idb', hash: 'deadbeef' })).rejects.toThrow(
      /missing uploaded asset blob/i,
    );
  });
});
