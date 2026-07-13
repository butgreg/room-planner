// Migration tests for the idb upgrade chain (CLAUDE.md invariant #7: schema stability). Each test
// simulates an existing user's browser at some prior version and asserts the later upgrade step(s)
// are purely additive: every pre-existing row survives untouched, and the new store(s) exist
// afterward.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { _resetDbForTests, DB_NAME, getDb } from './db';

async function deleteDb(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

beforeEach(async () => {
  await _resetDbForTests();
  await deleteDb();
});

afterEach(async () => {
  await _resetDbForTests();
});

describe('idb schema migrations', () => {
  it('v1 -> v3: preserves existing projects/assets/meta rows and adds the uploadedAssets store', async () => {
    // Manually build a v1-shaped database (mirrors db.ts's pre-v2 upgrade() body), bypassing this
    // module entirely, so this test doesn't just re-exercise DB_VERSION === 2 against itself.
    const v1db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        const projects = db.createObjectStore('projects', { keyPath: 'id' });
        projects.createIndex('by-updated', 'updatedAt');
        db.createObjectStore('assets');
        db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    const scene = { schemaVersion: 1, scan: null, objects: [], measurements: [], camera: null };
    await new Promise<void>((resolve, reject) => {
      const tx = v1db.transaction(['projects', 'assets', 'meta'], 'readwrite');
      tx.objectStore('projects').put({
        id: 'p1',
        name: 'Old project',
        createdAt: 1,
        updatedAt: 1,
        scene,
      });
      tx.objectStore('assets').put(new Blob(['legacy blob']), 'legacy-hash');
      tx.objectStore('meta').put('p1', 'lastProjectId');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    v1db.close();

    // Now open through the real module, which requests the CURRENT DB_VERSION - this exercises
    // the actual upgrade() path with oldVersion === 1, running every subsequent step (v2's
    // uploadedAssets store, v3's thumbs store) in one pass, exactly as a real returning user's
    // browser would.
    const db = await getDb();

    expect(db.objectStoreNames.contains('uploadedAssets')).toBe(true);
    expect(db.objectStoreNames.contains('thumbs')).toBe(true);

    const project = await db.get('projects', 'p1');
    expect(project).toMatchObject({ id: 'p1', name: 'Old project', createdAt: 1, updatedAt: 1 });
    expect(project?.scene).toEqual(scene);

    const blob = await db.get('assets', 'legacy-hash');
    expect(await blob?.text()).toBe('legacy blob');

    expect(await db.get('meta', 'lastProjectId')).toBe('p1');

    expect(await db.getAll('uploadedAssets')).toEqual([]);
    expect(await db.getAll('thumbs')).toEqual([]);
  });

  it('v2 -> v3: preserves existing uploadedAssets rows and adds the thumbs store', async () => {
    // Manually build a v2-shaped database (mirrors db.ts's pre-v3 upgrade() body).
    const v2db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        const projects = db.createObjectStore('projects', { keyPath: 'id' });
        projects.createIndex('by-updated', 'updatedAt');
        db.createObjectStore('assets');
        db.createObjectStore('meta');
        const uploadedAssets = db.createObjectStore('uploadedAssets', { keyPath: 'hash' });
        uploadedAssets.createIndex('by-created', 'createdAt');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    const dims = { width: 0.5, depth: 0.5, height: 0.5 };
    await new Promise<void>((resolve, reject) => {
      const tx = v2db.transaction('uploadedAssets', 'readwrite');
      tx.objectStore('uploadedAssets').put({ hash: 'h1', name: 'Old upload', dims, createdAt: 1 });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    v2db.close();

    const db = await getDb();

    expect(db.objectStoreNames.contains('thumbs')).toBe(true);
    expect(await db.getAll('thumbs')).toEqual([]);

    const row = await db.get('uploadedAssets', 'h1');
    expect(row).toEqual({ hash: 'h1', name: 'Old upload', dims, createdAt: 1 });
  });
});
