// Boot-reopen: on first mount, resume whatever project the user last had open (if any). Absence
// of a `lastProjectId`, or a stale id whose project row no longer exists, is the normal first-run
// case - this never throws the app into an error state, it just leaves the empty/untitled state
// in place.

import { useStore } from '@/state/store';
import { getMeta } from './db';
import { sweepOrphanedAssets } from './gc';

let bootPromise: Promise<void> | null = null;

async function run(): Promise<void> {
  try {
    const lastProjectId = await getMeta<string>('lastProjectId');
    if (lastProjectId) {
      await useStore.getState().openProject(lastProjectId);
    }
    // A project row must exist from the very first boot onward: `autosave.ts` is a no-op while
    // `project.projectId` is null, so without this, dropping a scan (or placing an object) before
    // ever visiting a "New Project" UI action would silently never persist - the doc would vanish
    // on reload. `openProject` above only resolves `projectId` when a prior project existed; if it
    // didn't (first-ever launch) or the stored id was stale, fall back to creating one now.
    if (!useStore.getState().project.projectId) {
      await useStore.getState().newProject();
    }
  } catch (err) {
    console.error('Failed to restore last project', err);
  } finally {
    // Marks boot-restore as settled regardless of outcome - this is what
    // `app/testHook.ts`'s `ready()` waits on so it doesn't hang forever on a restored project
    // that has no scan (or before any project/scan exists at all).
    useStore.setState((s) => ({ project: { ...s.project, bootStatus: 'ready' } }));
  }

  // Sweep-only asset GC runs once per boot, after project restore has settled either way
  // (CLAUDE.md invariant #7). Fire-and-forget: a GC failure must never block the app from
  // becoming usable, so it's logged rather than thrown/awaited by callers of
  // `restoreLastProject`.
  sweepOrphanedAssets()
    .then(({ swept }) => {
      if (swept > 0) {
        console.info(`sweepOrphanedAssets: reclaimed ${swept} orphaned asset blob(s)`);
      }
    })
    .catch((err) => {
      console.error('sweepOrphanedAssets failed', err);
    });
}

/**
 * Idempotent: the first call kicks off boot-restore and caches the promise; subsequent calls
 * (e.g. accidental double-invocation from a React effect) return the same promise rather than
 * restoring twice.
 */
export function restoreLastProject(): Promise<void> {
  if (!bootPromise) {
    bootPromise = run();
  }
  return bootPromise;
}

/** Only for tests: clears the cached boot promise so `restoreLastProject()` can be re-run. */
export function _resetBootForTests(): void {
  bootPromise = null;
}
