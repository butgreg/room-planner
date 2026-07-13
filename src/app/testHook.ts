// Dev/e2e-only seam: exposes window.__shelves for Playwright specs. Guarded end-to-end by
// import.meta.env.DEV so it is dead code (eliminated by Vite's static replacement + minifier)
// in production builds - never reaches window in a `npm run build` bundle.

import { invalidate } from '@react-three/fiber';
import type { WebGLRenderer } from 'three';
import { getCommitCount, resetCommitCount } from '@/app/commitCounter';
import { stopAutosaveForTests } from '@/persistence/autosave';
import { useStore } from '@/state/store';

let renderer: WebGLRenderer | null = null;

/** Called once from Viewport's onCreated so the test seam can read live GPU memory counters. */
export function registerRenderer(gl: WebGLRenderer): void {
  renderer = gl;
}

function getMemory() {
  return renderer ? { ...renderer.info.memory } : null;
}

/**
 * Resolves after the next invalidate-triggered render completes. frameloop="demand" has no
 * steady frame clock, so this calls invalidate() itself (idempotent if a render is already
 * pending) then chains two requestAnimationFrame hops: r3f's own demand-mode render loop
 * schedules its render via requestAnimationFrame at the moment invalidate() is called, so a rAF
 * callback registered immediately afterward is queued behind it and fires only once that render
 * has been submitted to the GPU; the second hop lets the compositor present the painted frame.
 */
function frameSettled(): Promise<void> {
  invalidate();
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function getState() {
  return structuredClone(useStore.getState().doc);
}

/**
 * Resolves once boot-restore has settled (`project.bootStatus === 'ready'`) AND either there's
 * no scan or the scan has finished ingest + BVH build, then after the next rendered frame. Boot
 * restore must be included or this hangs forever for a restored project with no scan (e.g. a
 * scene with only parametric objects) or before any project/scan exists at all; the bvhReady
 * wait is preserved unchanged for the normal scan-loading case existing specs depend on.
 */
function ready(): Promise<void> {
  return new Promise((resolve) => {
    const isReady = () => {
      const { doc, scanLoad, project } = useStore.getState();
      if (project.bootStatus !== 'ready') return false;
      if (scanLoad.status === 'loading') return false;
      return doc.scan === null || doc.scan.bvhReady === true;
    };
    if (isReady()) {
      frameSettled().then(resolve);
      return;
    }
    const unsubscribe = useStore.subscribe(() => {
      if (isReady()) {
        unsubscribe();
        frameSettled().then(resolve);
      }
    });
  });
}

export interface ShelvesTestHook {
  getState: typeof getState;
  ready: typeof ready;
  frameSettled: typeof frameSettled;
  getMemory: typeof getMemory;
  /** Cumulative React commits to the root DOM tree since the last `resetCommitCount()` (or page
   * load) - see `app/commitCounter.ts` for exactly what's counted and why. */
  getCommitCount: typeof getCommitCount;
  resetCommitCount: typeof resetCommitCount;
  /** Permanently stops the running autosave subscription - see `persistence/autosave.ts`'s
   * `stopAutosaveForTests` doc comment for why a commit-count-sensitive spec needs this. */
  stopAutosaveForTests: typeof stopAutosaveForTests;
}

declare global {
  interface Window {
    __shelves?: ShelvesTestHook;
  }
}

/** Call once from a top-level app component. No-op outside DEV. */
export function installTestHook(): void {
  if (!import.meta.env.DEV) return;
  window.__shelves = {
    getState,
    ready,
    frameSettled,
    getMemory,
    getCommitCount,
    resetCommitCount,
    stopAutosaveForTests,
  };
}
