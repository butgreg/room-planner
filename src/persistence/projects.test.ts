import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SceneDoc } from '@/core/types';
import { _resetDbForTests, DB_NAME, getDb } from './db';
import {
  createProject,
  deleteProject,
  listProjects,
  loadProject,
  renameProject,
  saveProject,
} from './projects';

function emptyScene(): SceneDoc {
  return { schemaVersion: 1, scan: null, objects: [], measurements: [], camera: null };
}

function mockNow(value: number): void {
  vi.spyOn(Date, 'now').mockReturnValue(value);
}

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

describe('projects CRUD (real idb instance)', () => {
  it('createProject creates a row retrievable via loadProject', async () => {
    mockNow(1000);
    const scene = emptyScene();
    const meta = await createProject('Kitchen', scene);

    expect(meta.name).toBe('Kitchen');
    expect(meta.id).toBeTruthy();
    expect(meta.createdAt).toBe(1000);
    expect(meta.updatedAt).toBe(1000);

    const loaded = await loadProject(meta.id);
    expect(loaded).toBeDefined();
    expect(loaded?.meta).toEqual(meta);
    expect(loaded?.scene).toEqual(scene);
  });

  it('loadProject returns undefined for an unknown id', async () => {
    expect(await loadProject('does-not-exist')).toBeUndefined();
  });

  it('saveProject updates the scene and bumps updatedAt without touching createdAt', async () => {
    mockNow(1000);
    const meta = await createProject('Living room', emptyScene());

    const nextScene: SceneDoc = {
      ...emptyScene(),
      measurements: [{ id: 'm1', a: [0, 0, 0], b: [1, 0, 0], createdAt: 5 }],
    };
    mockNow(2000);
    await saveProject(meta.id, nextScene);

    const loaded = await loadProject(meta.id);
    expect(loaded?.scene).toEqual(nextScene);
    expect(loaded?.meta.updatedAt).toBe(2000);
    expect(loaded?.meta.createdAt).toBe(1000);
  });

  it('saveProject throws for an unknown project id', async () => {
    await expect(saveProject('nope', emptyScene())).rejects.toThrow();
  });

  it('listProjects returns projects newest-updated first', async () => {
    mockNow(1000);
    const a = await createProject('A', emptyScene());
    mockNow(2000);
    const b = await createProject('B', emptyScene());
    mockNow(3000);
    const c = await createProject('C', emptyScene());

    const list = await listProjects();
    expect(list.map((p) => p.id)).toEqual([c.id, b.id, a.id]);
  });

  it('listProjects reorders after a save bumps updatedAt', async () => {
    mockNow(1000);
    const a = await createProject('A', emptyScene());
    mockNow(2000);
    const b = await createProject('B', emptyScene());

    mockNow(3000);
    await saveProject(a.id, emptyScene());

    const list = await listProjects();
    expect(list.map((p) => p.id)).toEqual([a.id, b.id]);
  });

  it('renameProject updates the name and is reflected in loadProject/listProjects', async () => {
    mockNow(1000);
    const meta = await createProject('Old name', emptyScene());
    mockNow(2000);
    await renameProject(meta.id, 'New name');

    const loaded = await loadProject(meta.id);
    expect(loaded?.meta.name).toBe('New name');
    expect(loaded?.meta.updatedAt).toBe(2000);

    const list = await listProjects();
    expect(list.find((p) => p.id === meta.id)?.name).toBe('New name');
  });

  it('renameProject is a no-op for an unknown id', async () => {
    await expect(renameProject('does-not-exist', 'X')).resolves.toBeUndefined();
  });

  it('deleteProject removes the row', async () => {
    const meta = await createProject('Temp', emptyScene());
    expect(await loadProject(meta.id)).toBeDefined();

    await deleteProject(meta.id);
    expect(await loadProject(meta.id)).toBeUndefined();
    expect(await listProjects()).toEqual([]);
  });

  it("projects don't bleed: two projects keep independent scenes", async () => {
    const a = await createProject('A', emptyScene());
    const b = await createProject('B', emptyScene());

    const sceneForA: SceneDoc = {
      ...emptyScene(),
      measurements: [{ id: 'm-a', a: [0, 0, 0], b: [1, 0, 0], createdAt: 1 }],
    };
    await saveProject(a.id, sceneForA);

    const loadedA = await loadProject(a.id);
    const loadedB = await loadProject(b.id);
    expect(loadedA?.scene).toEqual(sceneForA);
    expect(loadedB?.scene).toEqual(emptyScene());
  });

  it('migrateSceneDoc gates loadProject: a corrupted stored schemaVersion is rejected, not silently coerced', async () => {
    const meta = await createProject('Corrupt-me', emptyScene());

    // Reach past the public API to simulate a corrupted/foreign stored row (e.g. bit rot, a
    // future schema version written by a newer build) - loadProject must still reject it via
    // migrateSceneDoc rather than handing back a broken doc.
    const db = await getDb();
    const row = await db.get('projects', meta.id);
    if (!row) throw new Error('expected row to exist');
    await db.put('projects', { ...row, scene: { ...row.scene, schemaVersion: 999 } });

    await expect(loadProject(meta.id)).rejects.toThrow();
  });
});
