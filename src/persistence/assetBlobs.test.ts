import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAssetBlob, putAssetBlob } from './assetBlobs';
import { _resetDbForTests, DB_NAME, getDb } from './db';

beforeEach(async () => {
  await _resetDbForTests();
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('assetBlobs (content-addressed storage, real idb instance)', () => {
  it('putAssetBlob stores a blob retrievable by its hash key', async () => {
    const blob = new Blob(['hello world'], { type: 'text/plain' });
    await putAssetBlob('hash-1', blob);

    const loaded = await getAssetBlob('hash-1');
    expect(loaded).toBeDefined();
    expect(await loaded?.text()).toBe('hello world');
  });

  it('getAssetBlob returns undefined for an unknown hash', async () => {
    expect(await getAssetBlob('does-not-exist')).toBeUndefined();
  });

  it('putAssetBlob is a no-op (never re-writes) when the hash already exists', async () => {
    const original = new Blob(['original bytes'], { type: 'text/plain' });
    await putAssetBlob('hash-1', original);

    // A content-addressed key existing already means, by construction, that any new write for
    // that same key would be byte-identical - so a second put for the SAME hash, even with a
    // (deliberately, for this test) different payload, must never touch the stored value. This
    // is the "no-op on existing hash" contract this module's header comment documents.
    const db = await getDb();
    const putSpy = vi.spyOn(db, 'put');

    const different = new Blob(['different bytes - should never be written'], {
      type: 'text/plain',
    });
    await putAssetBlob('hash-1', different);

    expect(putSpy).not.toHaveBeenCalled();
    const loaded = await getAssetBlob('hash-1');
    expect(await loaded?.text()).toBe('original bytes');
  });

  it('putAssetBlob for a distinct hash does not disturb an existing entry', async () => {
    await putAssetBlob('hash-1', new Blob(['a'], { type: 'text/plain' }));
    await putAssetBlob('hash-2', new Blob(['b'], { type: 'text/plain' }));

    expect(await (await getAssetBlob('hash-1'))?.text()).toBe('a');
    expect(await (await getAssetBlob('hash-2'))?.text()).toBe('b');
  });

  it('concurrent putAssetBlob calls for the same new hash both resolve without error (idb write serialization)', async () => {
    const blob = new Blob(['concurrent'], { type: 'text/plain' });
    await Promise.all([
      putAssetBlob('hash-concurrent', blob),
      putAssetBlob('hash-concurrent', blob),
    ]);

    const loaded = await getAssetBlob('hash-concurrent');
    expect(await loaded?.text()).toBe('concurrent');
  });
});
