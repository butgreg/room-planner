// Debounced autosave: subscribes to the store's `doc` slice reference (not deep contents - the
// store always replaces `doc` with a new object on any doc-slice write, so a reference change is
// exactly "something changed") and persists it 800ms after the last change settles. Flushes
// immediately, bypassing the debounce, when the tab is backgrounded so a `visibilitychange` to
// `hidden` never loses the last <800ms of edits.
//
// No-op while no project exists yet (`project.projectId === null`) - `newProject`/`openProject`
// are what create that project row in the first place.

import { docToSceneDoc, useStore } from '@/state/store';
import { saveProject } from './projects';

const DEBOUNCE_MS = 800;

/**
 * The debounce timer `startAutosave`'s subscription schedules. Module-level (not closure-local to
 * `startAutosave`) so `flushAutosave` - callable from anywhere, including outside
 * `startAutosave`'s own closure - can always cancel a pending debounce before saving, not just the
 * scheduling side. Without this, a caller invoking the exported `flushAutosave` (as
 * `state/store.ts`'s `newProject`/`openProject` and various e2e specs do) would save the CURRENT
 * state immediately but leave the original timer armed - it fires again 800ms later regardless,
 * redundantly re-running the whole 'saving'->'saved' cycle (and its `SaveStateDot` DOM commits)
 * a second time at an unpredictable point the caller has no way to anticipate or wait out.
 */
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * Persists whatever's currently in the store for the currently-open project, right now,
 * cancelling any pending debounce timer first so it can never redundantly fire again later.
 * No-op if no project is open. Exported (in addition to being used internally by
 * `startAutosave`'s debounce/visibilitychange flush) so `state/store.ts`'s `newProject`/
 * `openProject` can flush the OUTGOING project's pending edit before switching - without this, an
 * edit made inside the 800ms debounce window immediately before a project switch is silently
 * lost: the switch replaces `doc`/`project.projectId` synchronously, so by the time the original
 * debounce timer would have fired, this function would otherwise read fresh state that already
 * points at the NEW project, and the outgoing project's edit is never written anywhere.
 */
export async function flushAutosave(): Promise<void> {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }

  const { project, doc } = useStore.getState();
  const projectId = project.projectId;
  if (!projectId) return;

  useStore.setState((s) =>
    s.project.projectId === projectId ? { project: { ...s.project, saveState: 'saving' } } : s,
  );
  try {
    const scene = docToSceneDoc(doc);
    await saveProject(projectId, scene);
    // The project may have changed (or the doc may have moved on again) while this save was
    // in flight; only report "saved" if we're still looking at the same project.
    useStore.setState((s) =>
      s.project.projectId === projectId ? { project: { ...s.project, saveState: 'saved' } } : s,
    );
  } catch (err) {
    console.error('Autosave failed', err);
    useStore.setState((s) =>
      s.project.projectId === projectId ? { project: { ...s.project, saveState: 'dirty' } } : s,
    );
  }
}

/** The most recent `startAutosave()` call's own unsubscribe - see `stopAutosaveForTests`'s doc
 * comment for why this is tracked at module level. */
let currentStop: (() => void) | null = null;

/** Starts the autosave subscription. Returns an unsubscribe function. */
export function startAutosave(): () => void {
  function scheduleSave(): void {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void flushAutosave();
    }, DEBOUNCE_MS);
  }

  const unsubscribeDoc = useStore.subscribe(
    (s) => s.doc,
    () => scheduleSave(),
  );

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') void flushAutosave();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const stop = () => {
    unsubscribeDoc();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (currentStop === stop) currentStop = null;
  };
  currentStop = stop;
  return stop;
}

/**
 * Dev/e2e-only: permanently stops the currently-running autosave subscription (no-op if none is
 * running). Exposed via `app/testHook.ts` so a spec that needs a deterministic React-commit count
 * (e.g. `parametric-placement.spec.ts`'s "zero React renders while dragging" test) can eliminate
 * autosave's own `TopBar`'s `SaveStateDot` 'saving'->'saved' commits from its measurement window
 * entirely, rather than trying to predict exactly how many land and when - `flushAutosave`'s own
 * async save + two `setState` calls are real, correct DOM-tree commits, just ones most gesture-
 * commit-count assertions have no reason to care about. Never called from the app itself; this
 * intentionally has no "resume" counterpart since every e2e test starts from a fresh page load.
 */
export function stopAutosaveForTests(): void {
  currentStop?.();
}
