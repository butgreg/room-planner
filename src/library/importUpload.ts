// Upload pipeline for user-supplied furniture GLBs (the plan's "Uploads" section): hash -> parse
// -> dims-confirm -> persist. Mirrors `scan/pipeline/ingest.ts`'s hashing approach via the shared
// `core/hash.ts` (`sha256Hex`, extracted from that pipeline since both ingestion paths need the
// exact same content-addressing behavior).
//
// Two-step shape (`parseUpload` then `confirmUpload`) matches the UI flow: the dims-confirm dialog
// needs the raw parsed bbox and a live preview *before* the user has typed/confirmed a true
// dimension, and only `confirmUpload` (called once the user commits) actually persists anything.
//
// Scale baking: real furniture has fixed proportions, so the user confirms exactly ONE true
// dimension and the same uniform `unitScale` is applied to all three axes (no scale gizmo - see
// CLAUDE.md's uniform-scale invariant for uploads). This is the ONE place `unitScale` is computed;
// the persisted `dims` row is the sole source of truth afterward (`library/assets.ts` looks it up
// via `listUploadedAssets()` and bakes the resulting scale onto the cached template at that
// module's own cache-population time, since the raw blob's bytes on disk can never be rescaled).

import type { Group } from 'three';
import { Box3, Vector3 } from 'three';
import { sha256Hex } from '@/core/hash';
import type { Dims } from '@/core/types';
import { putAssetBlob } from '@/persistence/assetBlobs';
import { recordUploadedAsset } from '@/persistence/uploadedAssets';
import { parseGlb } from '@/scan/loaders/gltf';

export interface ParsedUpload {
  hash: string;
  rawDims: Dims;
  previewGroup: Group;
}

function boundingDimsOf(group: Group): Dims {
  const box = new Box3().setFromObject(group);
  const size = box.getSize(new Vector3());
  return { width: size.x, depth: size.z, height: size.y };
}

/** Hashes and parses `file`, returning its raw (unscaled, file-unit) bounding dims and a preview
 * Group for the confirm dialog to render live. Does not persist anything - see `confirmUpload`. */
export async function parseUpload(file: File): Promise<ParsedUpload> {
  const [hash, buffer] = await Promise.all([sha256Hex(file), file.arrayBuffer()]);
  const gltf = await parseGlb(buffer);
  const previewGroup = gltf.scene;
  return { hash, rawDims: boundingDimsOf(previewGroup), previewGroup };
}

export type ConfirmedDimensionAxis = keyof Dims;

export interface ConfirmUploadResult {
  dims: Dims;
}

/**
 * Persists an uploaded asset once the user has confirmed its one true dimension. Computes a
 * uniform `unitScale = confirmedValueMeters / rawDims[confirmedDimensionAxis]` and applies it to
 * every axis of `rawDims` to produce the final, real-world `dims` - then writes the catalog row
 * (`recordUploadedAsset`) BEFORE the raw blob (content-addressed, deduped by `putAssetBlob`).
 * That order matters: `persistence/gc.ts`'s sweep-only GC treats a hash's presence in
 * `uploadedAssets` as a live reference - writing the reference first means a sweep that happens to
 * run between these two writes sees "referenced, no blob yet" (nothing to delete) rather than
 * "blob exists, not yet referenced" (which the old order could race and reclaim). If the blob
 * write itself then fails, the resulting reference-with-no-blob degrades to the placeholder box
 * (`scene/AssetObjectView.tsx`'s existing missing-asset fallback), never a crash.
 */
export async function confirmUpload(
  file: File,
  hash: string,
  name: string,
  rawDims: Dims,
  confirmedDimensionAxis: ConfirmedDimensionAxis,
  confirmedValueMeters: number,
): Promise<ConfirmUploadResult> {
  const rawValue = rawDims[confirmedDimensionAxis];
  if (!(rawValue > 0)) {
    throw new Error(
      `Cannot confirm upload dims: raw ${confirmedDimensionAxis} is ${rawValue} (must be positive).`,
    );
  }
  const unitScale = confirmedValueMeters / rawValue;
  const dims: Dims = {
    width: rawDims.width * unitScale,
    depth: rawDims.depth * unitScale,
    height: rawDims.height * unitScale,
  };

  await recordUploadedAsset({ hash, name, dims });
  await putAssetBlob(hash, file);

  return { dims };
}
