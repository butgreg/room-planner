// CRUD over the `projects` idb store. Every read that returns a `scene` runs it through
// `migrateSceneDoc` first (CLAUDE.md invariant #7 - every load path is gated).

import { newProjectId } from '@/core/ids';
import type { ProjectMeta, SceneDoc } from '@/core/types';
import { getDb } from './db';
import { migrateSceneDoc } from './serialize';

function toMeta(row: {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}): ProjectMeta {
  return { id: row.id, name: row.name, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

export async function createProject(name: string, scene: SceneDoc): Promise<ProjectMeta> {
  const db = await getDb();
  const now = Date.now();
  const row = { id: newProjectId(), name, createdAt: now, updatedAt: now, scene };
  await db.put('projects', row);
  return toMeta(row);
}

/** Persists `scene` for an existing project and bumps `updatedAt`. Throws if `id` is unknown. */
export async function saveProject(id: string, scene: SceneDoc): Promise<void> {
  const db = await getDb();
  const existing = await db.get('projects', id);
  if (!existing) {
    throw new Error(`saveProject: no project with id ${id}`);
  }
  await db.put('projects', { ...existing, scene, updatedAt: Date.now() });
}

export async function loadProject(
  id: string,
): Promise<{ meta: ProjectMeta; scene: SceneDoc } | undefined> {
  const db = await getDb();
  const row = await db.get('projects', id);
  if (!row) return undefined;
  return { meta: toMeta(row), scene: migrateSceneDoc(row.scene) };
}

/** Newest-first, via the `by-updated` index. */
export async function listProjects(): Promise<ProjectMeta[]> {
  const db = await getDb();
  const rows = await db.getAllFromIndex('projects', 'by-updated');
  return rows.map(toMeta).reverse();
}

/**
 * Every project's `scene`, migrated, in no particular order. Used by `gc.ts`'s sweep to compute
 * the union of all asset references across the whole app - unlike `loadProject`, a single
 * unreadable row is logged and skipped rather than failing the whole sweep, since GC must not
 * become unable to run just because one old project row is corrupt.
 */
export async function listProjectScenes(): Promise<SceneDoc[]> {
  const db = await getDb();
  const rows = await db.getAll('projects');
  const scenes: SceneDoc[] = [];
  for (const row of rows) {
    try {
      scenes.push(migrateSceneDoc(row.scene));
    } catch (err) {
      console.error(`listProjectScenes: skipping unreadable project ${row.id}`, err);
    }
  }
  return scenes;
}

export async function renameProject(id: string, name: string): Promise<void> {
  const db = await getDb();
  const existing = await db.get('projects', id);
  if (!existing) return;
  await db.put('projects', { ...existing, name, updatedAt: Date.now() });
}

export async function deleteProject(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('projects', id);
}
