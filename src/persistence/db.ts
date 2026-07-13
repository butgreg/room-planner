// IndexedDB schema (db `shelves`, v2) and a small typed wrapper around `idb`'s `openDB`, so the
// rest of `persistence/` never touches `idb`'s (or the native indexedDB) API directly.
//
// Stores:
//  - `projects`: one row per project, `scene` inlined as a `SceneDoc` (validated on read via
//    `serialize.ts`'s `migrateSceneDoc` - never trust a stored doc blindly), indexed by
//    `updatedAt` for "recent projects" listings. `thumb` is part of the schema for forward
//    stability (see the plan's persistence schema) but is never written in P4 - only reserved.
//  - `assets`: content-addressed (key = sha-256 hex of the blob) raw file bytes, shared across
//    projects (scan blobs and uploaded-furniture blobs alike). `gc.ts`'s `sweepOrphanedAssets`
//    (P5) is the only thing that ever deletes from this store, and only sweep-style at startup -
//    nothing else in `persistence/` deletes from `assets`.
//  - `uploadedAssets` (added in v2): one row per distinct uploaded-furniture blob the user has
//    ever confirmed dims for, keyed by the same sha-256 hash used as its `assets` blob key. This
//    is the catalog's "Your models" listing source - re-uploading the same file (same hash) just
//    refreshes the row rather than duplicating it. A hash's presence here counts as a live
//    reference for GC purposes even if the asset isn't currently placed in any scene.
//  - `thumbs` (added in v3): one 256px offscreen-rendered PNG/JPEG `Blob` per catalog entry,
//    keyed by the same cache-key `library/assets.ts` uses (`curated:<id>` / `idb:<hash>`), so a
//    thumbnail survives reloads instead of re-rendering on every catalog open. Not the same thing
//    as `ProjectRow.thumb` (a future per-project preview, still unused).
//  - `meta`: a flat key-value bag for small bits of global state (currently just
//    `lastProjectId`).

import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import type { Dims, SceneDoc } from '@/core/types';

export const DB_NAME = 'shelves';
export const DB_VERSION = 3;

export interface ProjectRow {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  scene: SceneDoc;
  /** Unused in P4 - reserved for a future thumbnail feature. Never populated yet. */
  thumb?: Blob;
}

export interface UploadedAssetRow {
  /** sha-256 hex digest of the uploaded blob - same key it's stored under in `assets`. */
  hash: string;
  name: string;
  dims: Dims;
  createdAt: number;
}

interface ShelvesDBSchema extends DBSchema {
  projects: {
    key: string;
    value: ProjectRow;
    indexes: { 'by-updated': number };
  };
  assets: {
    key: string;
    value: Blob;
  };
  uploadedAssets: {
    key: string;
    value: UploadedAssetRow;
    indexes: { 'by-created': number };
  };
  thumbs: {
    key: string;
    value: Blob;
  };
  meta: {
    key: string;
    // biome-ignore lint/suspicious/noExplicitAny: meta is a deliberately untyped key-value bag.
    value: any;
  };
}

export type ShelvesDB = IDBPDatabase<ShelvesDBSchema>;

let dbPromise: Promise<ShelvesDB> | null = null;

/** Singleton connection to the `shelves` idb database. Safe to call repeatedly/concurrently. */
export function getDb(): Promise<ShelvesDB> {
  if (!dbPromise) {
    dbPromise = openDB<ShelvesDBSchema>(DB_NAME, DB_VERSION, {
      // `oldVersion` is whatever version this browser's db was already at (0 for a brand-new
      // profile). Each block is additive and only runs for connections coming from below that
      // version, so an existing v1 user's `projects`/`assets`/`meta` rows are never touched by
      // the v2 step - it only ever creates the new `uploadedAssets` store.
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          const projects = db.createObjectStore('projects', { keyPath: 'id' });
          projects.createIndex('by-updated', 'updatedAt');
          db.createObjectStore('assets');
          db.createObjectStore('meta');
        }
        if (oldVersion < 2) {
          const uploadedAssets = db.createObjectStore('uploadedAssets', { keyPath: 'hash' });
          uploadedAssets.createIndex('by-created', 'createdAt');
        }
        if (oldVersion < 3) {
          db.createObjectStore('thumbs');
        }
      },
    });
  }
  return dbPromise;
}

/**
 * Only for tests: closes the current connection (if any) and drops the cached promise so a
 * fresh `getDb()` call reopens it. Closing matters - an open connection left dangling would
 * block a subsequent `indexedDB.deleteDatabase()` call forever (the delete request never fires
 * `success`/`error`/`blocked` until every open connection to that database is closed).
 */
export async function _resetDbForTests(): Promise<void> {
  const current = dbPromise;
  dbPromise = null;
  if (current) {
    (await current).close();
  }
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const db = await getDb();
  return (await db.get('meta', key)) as T | undefined;
}

export async function setMeta<T>(key: string, value: T): Promise<void> {
  const db = await getDb();
  await db.put('meta', value, key);
}
