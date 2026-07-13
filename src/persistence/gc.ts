// Sweep-only garbage collection for the content-addressed `assets` blob store (CLAUDE.md
// invariant #7: "GC is sweep-only at startup, never eager on delete"). This is the ONLY place in
// `persistence/` that ever deletes from `assets` - `assetBlobs.ts`/`projects.ts` never do.
//
// Runs once per app boot (wired into `bootstrap.ts`), never on individual project/object delete:
// deleting a project or removing a placed asset just drops the reference, leaving the blob
// (possibly still shared with other projects, or still live via `uploadedAssets`) alone until the
// next sweep reconciles the whole database in one pass.
//
// A blob's key is "live" iff it's referenced by at least one of:
//  (a) a project's `scene.scan.assetId`,
//  (b) a project's `scene.objects[]` entry with `kind === 'asset'` and `assetRef.source ===
//      'idb'` (its `assetRef.hash`),
//  (c) a row in the `uploadedAssets` store (an uploaded-but-not-yet-placed asset is still live -
//      the catalog listing itself is a reference, not just scene placement).
// `assetRef.source === 'curated'` entries are never in `assets` at all (curated GLBs are static
// files, not idb blobs), so they're simply never referenced here - nothing to special-case.

import { getDb } from './db';
import { listProjectScenes } from './projects';
import { listUploadedAssets } from './uploadedAssets';

export interface SweepResult {
  /** Number of orphaned blobs deleted from the `assets` store. */
  swept: number;
}

/** Computes the union of every currently-live asset hash across the whole app. */
async function collectReferencedHashes(): Promise<Set<string>> {
  const referenced = new Set<string>();

  const scenes = await listProjectScenes();
  for (const scene of scenes) {
    if (scene.scan) referenced.add(scene.scan.assetId);
    for (const obj of scene.objects) {
      if (obj.kind === 'asset' && obj.assetRef.source === 'idb') {
        referenced.add(obj.assetRef.hash);
      }
    }
  }

  const uploaded = await listUploadedAssets();
  for (const row of uploaded) referenced.add(row.hash);

  return referenced;
}

/**
 * Deletes every `assets` blob not referenced by any project scan/placed-asset or `uploadedAssets`
 * row. Safe to call repeatedly - a second run with no new orphans deletes nothing.
 */
export async function sweepOrphanedAssets(): Promise<SweepResult> {
  const referenced = await collectReferencedHashes();

  const db = await getDb();
  const allKeys = await db.getAllKeys('assets');

  let swept = 0;
  for (const key of allKeys) {
    if (!referenced.has(key)) {
      await db.delete('assets', key);
      swept++;
    }
  }
  return { swept };
}
