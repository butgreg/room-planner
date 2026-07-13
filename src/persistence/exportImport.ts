// `.shelves` archive export/import (P6 "Export/import - fully self-contained archives", per the
// plan). A `.shelves` file is a plain zip (via `fflate`, main-thread `zipSync`/`unzipSync` - this
// runs once on an explicit user action, not a hot path, so no worker variant is warranted):
//
//   manifest.json         - a `ShelvesArchiveManifest` (archive format marker + the project's
//                            `SceneDoc`, asset refs UNCHANGED, + a curated id -> hash map)
//   assets/<sha-256 hex>  - every asset blob the scene actually references, content-addressed
//                            exactly like the idb `assets` store - the scan's raw bytes, every
//                            `kind:'asset'` object backed by an idb-sourced blob, AND every
//                            curated GLB referenced (embedded so the export is self-contained even
//                            if a future app version changes/removes that curated model).
//
// Export never rewrites asset refs - `{source:'curated',id}` stays curated, `{source:'idb',hash}`
// stays idb, in the SceneDoc written into the manifest. Resolution is entirely an IMPORT-time
// decision (see `resolveImportedAssetObject` below), per the plan: a curated ref is trusted as the
// LOCAL bundled model only when its id resolves AND the manifest's current `dims` for that id
// still match the placed object's own cached `dims` within `core/dims.ts`'s shared 2% tolerance -
// otherwise (unknown id, or drift beyond 2%) it falls through to the embedded blob, ingested into
// idb and rewritten to `{source:'idb',hash}`, so an evolving curated library can never silently
// change an already-placed object's real-world footprint.
//
// Both directions reuse the existing content-addressed/gated primitives rather than duplicating
// any of their logic: `core/hash.ts`'s `sha256Hex` for curated-GLB hashing, `assetBlobs.ts`'s
// `getAssetBlob`/`putAssetBlob` for the blob store (dedup-on-write is already built in), and
// critically `serialize.ts`'s `migrateSceneDoc` as the ONE gate every load path (idb hydration AND
// this import path) must pass a stored doc through before it becomes a trusted `SceneDoc`
// (CLAUDE.md invariant #7). Import finishes by calling `state/store.ts`'s `openProject` on the
// freshly-created project - reusing its existing scan-rebuild/dispose/switchToken correctness
// rather than re-implementing any part of "load a SceneDoc into the live store" here.

import { strFromU8, strToU8, type Unzipped, unzipSync, zipSync } from 'fflate';
import { dimsWithinTolerance } from '@/core/dims';
import { sha256Hex } from '@/core/hash';
import type { AssetObject, PlacedObject, SceneDoc } from '@/core/types';
import { CURATED_LIBRARY } from '@/library/manifest';
import { useStore } from '@/state/store';
import { getAssetBlob, putAssetBlob } from './assetBlobs';
import { createProject, loadProject } from './projects';
import { migrateSceneDoc } from './serialize';

/** Archive container format version - distinct from `SceneDoc.schemaVersion` (the scene payload
 * inside it). Bumped only if `ShelvesArchiveManifest`'s own shape changes; an unrecognized value
 * throws rather than being silently coerced, mirroring `migrateSceneDoc`'s philosophy. */
export const ARCHIVE_VERSION = 1;

/** Same 2%-tolerance number `scripts/check-manifest.ts` enforces at the build-time verify gate,
 * reused here (via `core/dims.ts`) so both call sites can never drift apart. */
const CURATED_DIMS_TOLERANCE = 0.02;

export interface ShelvesArchiveManifest {
  archiveVersion: number;
  scene: SceneDoc;
  /** Curated library id -> content hash of that id's `.glb` bytes AT EXPORT TIME, so import can
   * look up the embedded `assets/<hash>` entry for a curated ref without re-deriving the hash
   * (which would require re-fetching/re-hashing the CURRENT app's copy of that model - not
   * necessarily the one the exporter had). */
  curatedHashes: Record<string, string>;
}

const MANIFEST_ENTRY = 'manifest.json';
const assetEntryPath = (hash: string): string => `assets/${hash}`;

async function fetchCuratedGlbBlob(id: string): Promise<Blob> {
  const entry = CURATED_LIBRARY.find((e) => e.id === id);
  if (!entry) {
    throw new Error(`exportProject: unknown curated library asset id "${id}".`);
  }
  // Mirrors `library/assets.ts`'s `buildCuratedTemplate` fetch of the same Vite-resolved
  // `?url` path - see that module for why curated GLBs are fetched rather than statically
  // imported as bytes.
  const res = await fetch(entry.glbPath);
  if (!res.ok) {
    throw new Error(
      `exportProject: failed to fetch curated asset "${id}" (${res.status} ${res.statusText}).`,
    );
  }
  return new Blob([await res.arrayBuffer()]);
}

/**
 * Builds a self-contained `.shelves` archive `Blob` for `projectId`'s current saved state (via
 * `loadProject`, itself gated through `migrateSceneDoc`). Every asset the scene actually
 * references - the scan's raw bytes, every idb-sourced placed asset, and every curated GLB
 * referenced (re-hashed from its live bytes) - is embedded under `assets/<hash>`; a reference
 * whose blob can no longer be found in idb (a project that already outlived its own scan/asset
 * blob) is simply skipped rather than failing the whole export - import degrades any such gap to
 * the same labeled-placeholder-box fallback a live scene already uses for a missing asset.
 */
export async function exportProject(projectId: string): Promise<Blob> {
  const loaded = await loadProject(projectId);
  if (!loaded) {
    throw new Error(`exportProject: no project with id "${projectId}".`);
  }
  const scene = loaded.scene;

  const blobsByHash = new Map<string, Blob>();
  const curatedHashes: Record<string, string> = {};

  async function ensureIdbBlobEmbedded(hash: string): Promise<void> {
    if (blobsByHash.has(hash)) return;
    const blob = await getAssetBlob(hash);
    if (blob) blobsByHash.set(hash, blob);
  }

  async function ensureCuratedBlobEmbedded(id: string): Promise<void> {
    if (curatedHashes[id]) return;
    const blob = await fetchCuratedGlbBlob(id);
    const hash = await sha256Hex(blob);
    curatedHashes[id] = hash;
    if (!blobsByHash.has(hash)) blobsByHash.set(hash, blob);
  }

  if (scene.scan) {
    await ensureIdbBlobEmbedded(scene.scan.assetId);
  }
  for (const obj of scene.objects) {
    if (obj.kind !== 'asset') continue;
    if (obj.assetRef.source === 'idb') {
      await ensureIdbBlobEmbedded(obj.assetRef.hash);
    } else {
      await ensureCuratedBlobEmbedded(obj.assetRef.id);
    }
  }

  const manifest: ShelvesArchiveManifest = {
    archiveVersion: ARCHIVE_VERSION,
    scene,
    curatedHashes,
  };

  const zipInput: Record<string, Uint8Array> = {
    [MANIFEST_ENTRY]: strToU8(JSON.stringify(manifest)),
  };
  for (const [hash, blob] of blobsByHash) {
    zipInput[assetEntryPath(hash)] = new Uint8Array(await blob.arrayBuffer());
  }

  const zipped = zipSync(zipInput);
  // `zipSync`'s Uint8Array is a fresh, exactly-sized buffer - safe to hand straight to Blob.
  return new Blob([zipped], { type: 'application/zip' });
}

/**
 * Resolves one imported `kind:'asset'` object's ref per the plan's precedence: (1) trust the
 * locally bundled curated model if its id resolves and its manifest `dims` still match this
 * object's cached `dims` within 2%; (2) otherwise ingest the archive's embedded blob into idb
 * (deduped automatically by `putAssetBlob`) and rewrite the ref to `{source:'idb',hash}`; a blob
 * genuinely missing from the archive (corrupt export) is left as an idb ref with no blob, which
 * `scene/AssetObjectView.tsx` already renders as a labeled placeholder box - never a crash.
 */
async function resolveImportedAssetObject(
  obj: AssetObject,
  curatedHashes: Record<string, string>,
  archiveAssets: Unzipped,
): Promise<AssetObject> {
  let fallbackHash: string | null = null;

  // Captured as a `const` (rather than repeatedly narrowing `obj.assetRef`) so TS's narrowing
  // survives inside the `.find()` callback below - narrowing a mutable parameter's property
  // access does not persist across a closure boundary.
  const ref = obj.assetRef;
  if (ref.source === 'curated') {
    const entry = CURATED_LIBRARY.find((e) => e.id === ref.id);
    if (entry && dimsWithinTolerance(entry.dims, obj.dims, CURATED_DIMS_TOLERANCE)) {
      return obj; // keep the curated ref as-is; the bundled model's footprint is still trustworthy
    }
    fallbackHash = curatedHashes[ref.id] ?? null;
  } else {
    fallbackHash = ref.hash;
  }

  if (!fallbackHash) {
    // No hash to fall back to at all (a manifest missing its curatedHashes entry) - nothing
    // sane to resolve against; leave the ref untouched and let it degrade to the placeholder.
    return obj;
  }

  const bytes = archiveAssets[assetEntryPath(fallbackHash)];
  if (bytes) {
    await putAssetBlob(fallbackHash, new Blob([bytes]));
  }
  return { ...obj, assetRef: { source: 'idb', hash: fallbackHash } };
}

function deriveProjectName(fileName: string): string {
  const base = fileName.replace(/\.shelves$/i, '').trim();
  return base.length > 0 ? base : 'Imported project';
}

/**
 * Imports a `.shelves` archive as a brand-new project (never overwrites an existing one).
 * Unzips, validates `archiveVersion`, and passes the embedded scene through `migrateSceneDoc` -
 * the mandatory schema gate (CLAUDE.md invariant #7) - before trusting any of it. Every placed
 * asset ref is resolved per `resolveImportedAssetObject`; the scan's blob (if any) is ingested
 * into idb under its unchanged content hash the same way. The resulting `SceneDoc` is persisted
 * as a new project row, and `state/store.ts`'s `openProject` is called on it so the caller can
 * immediately switch to a fully-loaded project (reusing that action's existing scan-rebuild/
 * dispose/switchToken correctness rather than reimplementing it here).
 */
export async function importProject(file: File): Promise<{ projectId: string }> {
  const archive = unzipSync(new Uint8Array(await file.arrayBuffer()));

  const manifestBytes = archive[MANIFEST_ENTRY];
  if (!manifestBytes) {
    throw new Error('importProject: archive is missing manifest.json.');
  }
  const rawManifest = JSON.parse(strFromU8(manifestBytes)) as {
    archiveVersion?: unknown;
    scene?: unknown;
    curatedHashes?: unknown;
  };

  if (rawManifest.archiveVersion !== ARCHIVE_VERSION) {
    throw new Error(
      `importProject: unsupported archiveVersion ${JSON.stringify(rawManifest.archiveVersion)}.`,
    );
  }

  // The mandatory gate (CLAUDE.md invariant #7) - never trust an archive's scene payload without
  // running it through the same migration/validation idb hydration uses.
  const scene = migrateSceneDoc(rawManifest.scene);

  const curatedHashes: Record<string, string> =
    rawManifest.curatedHashes && typeof rawManifest.curatedHashes === 'object'
      ? (rawManifest.curatedHashes as Record<string, string>)
      : {};

  const objects: PlacedObject[] = [];
  for (const obj of scene.objects) {
    if (obj.kind !== 'asset') {
      objects.push(obj);
      continue;
    }
    objects.push(await resolveImportedAssetObject(obj, curatedHashes, archive));
  }

  if (scene.scan) {
    const bytes = archive[assetEntryPath(scene.scan.assetId)];
    if (bytes) {
      await putAssetBlob(scene.scan.assetId, new Blob([bytes]));
    }
    // A missing blob is left exactly as `openProject` already handles it for any project whose
    // scan blob has gone missing (logs and continues with no scan restored) - see that action's
    // own handling below via the `openProject` call.
  }

  const importedScene: SceneDoc = { ...scene, objects };
  const meta = await createProject(deriveProjectName(file.name), importedScene);

  await useStore.getState().openProject(meta.id);

  return { projectId: meta.id };
}
