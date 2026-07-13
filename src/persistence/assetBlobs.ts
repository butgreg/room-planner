// Content-addressed raw blob storage in the `assets` idb store. Keys are sha-256 hex digests
// (see `scan/pipeline/ingest.ts`'s `sha256Hex`), so an existing entry for a given hash is always
// byte-identical to any new write for that same hash - `putAssetBlob` is therefore a no-op when
// the key already exists, never a re-write.
//
// P4 only ever calls this for the currently-loaded scan's raw bytes. Sweep-only GC (union of all
// projects' references, delete orphans, run at startup) is deferred to P5 per the plan's build
// order - nothing in this module deletes from `assets`.

import { getDb } from './db';

export async function putAssetBlob(hash: string, blob: Blob): Promise<void> {
  const db = await getDb();
  const existing = await db.get('assets', hash);
  if (existing) return;
  await db.put('assets', blob, hash);
}

export async function getAssetBlob(hash: string): Promise<Blob | undefined> {
  const db = await getDb();
  return db.get('assets', hash);
}
