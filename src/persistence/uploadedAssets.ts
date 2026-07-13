// CRUD over the `uploadedAssets` idb store - the catalog's "Your models" listing source. Rows
// are keyed by the same sha-256 content hash used for the underlying blob in the `assets` store
// (see `assetBlobs.ts`), so `recordUploadedAsset` is an upsert by construction: re-uploading a
// file that hashes to an existing row just refreshes its name/dims/createdAt rather than
// duplicating it.
//
// A row's mere presence here is a live reference for `gc.ts`'s sweep - an uploaded-but-never-
// placed asset must survive orphan collection.

import type { Dims } from '@/core/types';
import { getDb, type UploadedAssetRow } from './db';

export type { UploadedAssetRow };

export interface RecordUploadedAssetInput {
  hash: string;
  name: string;
  dims: Dims;
}

export async function recordUploadedAsset(entry: RecordUploadedAssetInput): Promise<void> {
  const db = await getDb();
  const row: UploadedAssetRow = { ...entry, createdAt: Date.now() };
  await db.put('uploadedAssets', row);
}

/** Newest-first, via the `by-created` index. */
export async function listUploadedAssets(): Promise<UploadedAssetRow[]> {
  const db = await getDb();
  const rows = await db.getAllFromIndex('uploadedAssets', 'by-created');
  return rows.reverse();
}
