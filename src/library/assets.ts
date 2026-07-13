// Module-level, reference-counted furniture-asset registry. Mirrors scan/assets.ts's "THREE
// objects never go in zustand, live only in a module-level Map keyed by id" pattern, but with one
// key difference: unlike the scan (only ever one loaded at a time), the SAME curated or uploaded
// asset can be placed multiple times in one scene, and `Object3D.clone()` is SHALLOW - cloned
// meshes share the exact same geometry/material references as the template they were cloned from.
// So this registry parses+caches each distinct asset's template Group exactly ONCE (keyed by
// `cacheKeyForAssetRef`), hands every caller a fresh `.clone(true)` of that cached template, and
// disposes the template only when the last live clone's caller releases it (refcounting) - see the
// module header of the P5 task brief this file was built against for the full design rationale.
//
// Disposal chokepoint discipline (CLAUDE.md invariant #6): geometries go through
// `core/dispose.ts`'s `disposeGeometries`. Materials are NOT covered by that chokepoint (it never
// disposes materials - see its doc comment) and, unlike `parametric/materials.ts`'s shared/cached
// palette, GLB-parsed materials are per-parse-unique - so this module disposes them itself, once
// per template, mirroring `scene/AssetPlaceholder.tsx`'s manual-material-disposal pattern.

import type { Group, Material, Object3D } from 'three';
import { Box3, Vector3 } from 'three';
import { disposeGeometries } from '@/core/dispose';
import type { AssetRef, Dims } from '@/core/types';
import { getAssetBlob } from '@/persistence/assetBlobs';
import { listUploadedAssets } from '@/persistence/uploadedAssets';
import { parseGlb } from '@/scan/loaders/gltf';
import { CURATED_LIBRARY } from './manifest';

/** Same cache-key scheme `persistence/thumbs.ts` uses for its idb cache keys, so a rendered
 * thumbnail and a live template always agree on identity for a given asset. */
export function cacheKeyForAssetRef(ref: AssetRef): string {
  return ref.source === 'curated' ? `curated:${ref.id}` : `idb:${ref.hash}`;
}

interface BuiltTemplate {
  template: Group;
  materials: Set<Material>;
}

interface CacheEntry {
  refCount: number;
  templatePromise: Promise<BuiltTemplate>;
}

const cache = new Map<string, CacheEntry>();

function collectMaterials(root: Object3D): Set<Material> {
  const materials = new Set<Material>();
  root.traverse((obj) => {
    const mesh = obj as unknown as { material?: Material | Material[] };
    if (!mesh.material) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      materials.add(m);
    }
  });
  return materials;
}

async function buildCuratedTemplate(id: string): Promise<Group> {
  const entry = CURATED_LIBRARY.find((e) => e.id === id);
  if (!entry) throw new Error(`Unknown curated library asset id: "${id}"`);
  const res = await fetch(entry.glbPath);
  if (!res.ok) {
    throw new Error(`Failed to fetch curated asset "${id}" (${res.status} ${res.statusText}).`);
  }
  const buffer = await res.arrayBuffer();
  const gltf = await parseGlb(buffer);
  return gltf.scene;
}

/**
 * Uploaded blobs are raw file bytes in unknown units - the confirmed real-world `dims` (computed
 * once at upload-confirm time, see `importUpload.ts`'s `confirmUpload`) is the source of truth,
 * never the raw parsed bbox. This bakes a uniform correction scale onto the template's root Group
 * exactly once (here, at template-cache-population time) so every future `.clone(true)` inherits
 * it for free - no per-clone recomputation, no geometry rewrite.
 */
function applyUploadedScale(root: Group, dims: Dims): void {
  const rawBbox = new Box3().setFromObject(root);
  const rawSize = rawBbox.getSize(new Vector3());
  // confirmUpload() applies its unitScale uniformly across all three axes, so any axis's
  // dims/rawSize ratio should agree - pick the largest raw extent for numeric stability (a flat
  // rug's raw height, for example, could be near zero and amplify float error).
  const candidates: Array<{ raw: number; scaled: number }> = [
    { raw: rawSize.x, scaled: dims.width },
    { raw: rawSize.y, scaled: dims.height },
    { raw: rawSize.z, scaled: dims.depth },
  ];
  const best = candidates.reduce((a, b) => (b.raw > a.raw ? b : a));
  if (best.raw <= 1e-9) return; // degenerate raw geometry; nothing sane to scale by
  root.scale.setScalar(best.scaled / best.raw);
  root.updateMatrixWorld(true);
}

async function buildUploadedTemplate(hash: string): Promise<Group> {
  const blob = await getAssetBlob(hash);
  if (!blob) throw new Error(`Missing uploaded asset blob for hash "${hash}".`);
  const rows = await listUploadedAssets();
  const row = rows.find((r) => r.hash === hash);
  if (!row) throw new Error(`Missing uploaded asset catalog row for hash "${hash}".`);

  const buffer = await blob.arrayBuffer();
  const gltf = await parseGlb(buffer);
  const group = gltf.scene;
  applyUploadedScale(group, row.dims);
  return group;
}

async function buildTemplate(ref: AssetRef): Promise<BuiltTemplate> {
  const template =
    ref.source === 'curated'
      ? await buildCuratedTemplate(ref.id)
      : await buildUploadedTemplate(ref.hash);
  return { template, materials: collectMaterials(template) };
}

/**
 * Resolves to a fresh `.clone(true)` of `ref`'s cached template, parsing (and caching) the
 * template on first call for that cache key. Increments the cache key's reference count by one
 * per call - every successful resolution MUST be paired with exactly one later `releaseAsset(ref)`
 * call once the caller is done with its clone (e.g. on unmount).
 *
 * On failure (unknown curated id, missing idb blob/catalog row, parse error), the cache entry is
 * evicted and the returned promise rejects - callers do not need to (and should not) call
 * `releaseAsset` after a rejected `acquireAsset`.
 */
export function acquireAsset(ref: AssetRef): Promise<Group> {
  const key = cacheKeyForAssetRef(ref);
  let entry = cache.get(key);
  if (!entry) {
    const templatePromise = buildTemplate(ref).catch((err: unknown) => {
      // Evict on failure so a subsequent acquire (e.g. after a transient network blip) retries
      // fresh instead of replaying the same rejection forever.
      cache.delete(key);
      throw err;
    });
    entry = { refCount: 0, templatePromise };
    cache.set(key, entry);
  }
  entry.refCount++;
  return entry.templatePromise.then((built) => built.template.clone(true));
}

/**
 * Decrements `ref`'s cache-key reference count; when it reaches zero, disposes the template's
 * geometries (via `core/dispose.ts`'s chokepoint) and every material the template's meshes
 * reference, then evicts the cache entry. No-op if `ref`'s cache key isn't currently registered
 * (already disposed, or the matching `acquireAsset` call never resolved).
 */
export function releaseAsset(ref: AssetRef): void {
  const key = cacheKeyForAssetRef(ref);
  const entry = cache.get(key);
  if (!entry) return;

  entry.refCount--;
  if (entry.refCount > 0) return;

  cache.delete(key);
  entry.templatePromise
    .then((built) => {
      disposeGeometries(built.template);
      for (const material of built.materials) material.dispose();
    })
    .catch(() => {
      // Build never succeeded - nothing was cached, nothing to dispose.
    });
}

/** Disposes and evicts every currently-cached template regardless of reference count. Intended
 * for hard resets / test teardown only - never call this while any acquired clone is still
 * mounted in the scene. */
export function disposeAllAssetTemplates(): void {
  for (const key of [...cache.keys()]) {
    const entry = cache.get(key);
    if (!entry) continue;
    cache.delete(key);
    entry.templatePromise
      .then((built) => {
        disposeGeometries(built.template);
        for (const material of built.materials) material.dispose();
      })
      .catch(() => {});
  }
}
