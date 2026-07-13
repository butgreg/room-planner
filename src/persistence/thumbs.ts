// Cached catalog thumbnails in the `thumbs` idb store. Keys are the same cache-key
// `library/assets.ts` uses for its in-memory asset registry (`curated:<id>` / `idb:<hash>`), so a
// thumbnail rendered once survives reloads - `library/thumbnails.ts` checks here before doing any
// offscreen render.

import { getDb } from './db';

export async function getThumbnail(key: string): Promise<Blob | undefined> {
  const db = await getDb();
  return db.get('thumbs', key);
}

export async function putThumbnail(key: string, blob: Blob): Promise<void> {
  const db = await getDb();
  await db.put('thumbs', blob, key);
}
