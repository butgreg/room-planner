// Regression test for the dispose.ts <-> scan/pipeline/materials.ts shared-matcap-texture bug:
// disposeGeometries()'s generic per-material texture walk used to dispose
// MeshMatcapMaterial.matcap unconditionally, but that texture is a module-level singleton shared
// across every scan (scan/pipeline/materials.ts's getMatcapTexture()) - disposing it when
// replacing one matcap-mode scan permanently broke every subsequent STL/colorless-PLY load.
//
// Reproduces end-to-end at the pipeline-function level (no React/DOM): build a first matcap-mode
// scan, dispose it the same way a real scan-replace does (disposeGeometries on its root, per
// core/dispose.ts's chokepoint invariant), then build a *second* matcap-mode scan and assert its
// material's matcap texture is the same shared instance and was never disposed.

import { BufferAttribute, BufferGeometry, Group, Mesh, MeshMatcapMaterial, Texture } from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignScanMaterials } from '@/scan/pipeline/materials';
import { disposeGeometries } from './dispose';

// assignScanMaterials's matcap branch calls `new TextureLoader().load(...)`, which reaches
// `document.createElementNS` (three's ImageLoader) - stub just enough for the synchronous
// Texture handle to be constructed, matching ingest.test.ts's approach.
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

function buildColorlessScanGroup(): Group {
  // A single triangle, no vertex colors, no map -> assignScanMaterials's matcap branch.
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
  );
  const mesh = new Mesh(geometry);
  const group = new Group();
  group.name = 'scan-root';
  group.add(mesh);
  return group;
}

describe('disposeGeometries + shared matcap texture (scan/pipeline/materials.ts)', () => {
  it('marks the shared matcap texture so the generic texture walk skips it', () => {
    const group = buildColorlessScanGroup();
    const result = assignScanMaterials(group);
    expect(result.renderMode).toBe('matcap');

    let mesh: Mesh | undefined;
    group.traverse((obj) => {
      if (obj instanceof Mesh) mesh = obj;
    });
    const material = mesh?.material as MeshMatcapMaterial;
    expect(material.matcap?.userData.shared).toBe(true);
  });

  it('does not dispose the shared matcap texture when a matcap-mode scan is replaced', () => {
    // First scan load.
    const firstGroup = buildColorlessScanGroup();
    assignScanMaterials(firstGroup);
    let firstMesh: Mesh | undefined;
    firstGroup.traverse((obj) => {
      if (obj instanceof Mesh) firstMesh = obj;
    });
    if (!firstMesh) throw new Error('expected a Mesh child in the first scan group.');
    const sharedTexture = (firstMesh.material as MeshMatcapMaterial).matcap;
    expect(sharedTexture).toBeTruthy();

    let disposedEventFired = false;
    sharedTexture?.addEventListener('dispose', () => {
      disposedEventFired = true;
    });

    // Simulate replacing the scan: dispose the first scan's root through the real chokepoint.
    disposeGeometries(firstGroup);
    expect(disposedEventFired).toBe(false);

    // Second scan load, after the first was disposed - this is the exact regression scenario:
    // a second matcap-mode scan must still render correctly (a usable, non-disposed texture).
    const secondGroup = buildColorlessScanGroup();
    assignScanMaterials(secondGroup);
    let secondMesh: Mesh | undefined;
    secondGroup.traverse((obj) => {
      if (obj instanceof Mesh) secondMesh = obj;
    });
    if (!secondMesh) throw new Error('expected a Mesh child in the second scan group.');
    const secondTexture = (secondMesh.material as MeshMatcapMaterial).matcap;

    expect(secondTexture).toBe(sharedTexture); // same module-level singleton, reused
    expect(secondTexture?.image).toBeDefined(); // still a live, usable texture handle

    // Disposing the second scan must also leave the shared texture intact.
    disposeGeometries(secondGroup);
    expect(disposedEventFired).toBe(false);
  });

  it('still disposes non-shared per-mesh textures normally (no over-broad skip)', () => {
    const group = new Group();
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
    );
    const material = new MeshMatcapMaterial();
    // A non-shared texture (no userData.shared flag) on the same material slot must still be
    // disposed - only explicitly-flagged shared textures are protected.
    const ownedTexture = new Texture();
    material.matcap = ownedTexture;
    const mesh = new Mesh(geometry, material);
    group.add(mesh);

    let disposedEventFired = false;
    ownedTexture.addEventListener('dispose', () => {
      disposedEventFired = true;
    });

    disposeGeometries(group);
    expect(disposedEventFired).toBe(true);
  });
});
