// Single window-level keydown handler for the app's global shortcut map (P6 - see the plan's
// "Keyboard map" line and CLAUDE.md). This is `ui`/`app` glue, not part of the pure
// `interaction/` layer: it freely imports React and the DOM, reads live store state via
// `useStore.getState()` (never a render-time selector - there is nothing to render here), and
// dispatches store actions/commands directly. It does NOT own the Esc cascade (gesture ->
// selection -> drawer) - that stays in `scene/InteractionController.tsx`'s own `onKeyDown`,
// which is wired to the same pure `interaction/gestures.ts` state machine the pointer-gesture
// code already depends on. Two separate listeners, two separate concerns.
//
// Every branch below no-ops whenever the event's target is an `INPUT`/`TEXTAREA` (typing in the
// Inspector's width field must never also delete the selected object, undo, etc.) - same
// precedent as `scene/InteractionController.tsx`'s and `ui/CatalogDrawer.tsx`'s Esc handling.
//
// `Alt` is deliberately NOT handled here: the plan's keyboard map lists it as "no-snap / wall
// height", but that's a live modifier read during a pointer drag gesture (`e.altKey`), already
// threaded through `scene/InteractionController.tsx` -> `interaction/snapping.ts`'s
// `altSuspend` (see `buildSnapContext`). A standalone `keydown` handler for bare `Alt` here would
// be redundant with (and could race) that existing plumbing.

import { useEffect } from 'react';
import type { DisplayUnit, Transform } from '@/core/types';
import { flushAutosave } from '@/persistence/autosave';
import { requestFrame } from '@/scene/cameraCommands';
import { useStore } from '@/state/store';

const NUDGE_STEP_M = 0.01;
const NUDGE_STEP_SHIFT_M = 0.1;

/** Flat cycle through every `DisplayUnit`, metric block first then imperial - `U` walks this in
 * order and wraps around. A single flat cycle (rather than two independent metric/imperial
 * toggles) was chosen so the key always does exactly one thing regardless of the current unit,
 * and every unit is reachable by repeated presses from any starting point. */
const UNIT_CYCLE: readonly DisplayUnit[] = ['mm', 'cm', 'm', 'in', 'ftin'];

function nextUnit(current: DisplayUnit): DisplayUnit {
  const index = UNIT_CYCLE.indexOf(current);
  return UNIT_CYCLE[(index + 1) % UNIT_CYCLE.length] as DisplayUnit;
}

function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && ['INPUT', 'TEXTAREA'].includes(target.tagName);
}

/** No Ctrl/Cmd/Alt held - the guard every bare-letter shortcut below uses so it doesn't also
 * fire (or steal focus from a browser/OS default) when it's part of a modifier combo, e.g. typing
 * `Ctrl+V`/`Alt+F4` should never also switch tools. */
function isBareKey(e: KeyboardEvent): boolean {
  return !e.ctrlKey && !e.metaKey && !e.altKey;
}

function isCtrlOrMeta(e: KeyboardEvent): boolean {
  return e.ctrlKey || e.metaKey;
}

/**
 * Nudges a placed object's world-space X/Z position by one `ArrowKey` step (`Shift` = the 10x
 * step) and commits it as a single undoable transform update, matching `updateObjectTransform`'s
 * "one command per gesture, merge via `mergeKey` within 1s" contract (CLAUDE.md invariant #5):
 * rapid repeated taps of the same axis coalesce into one history entry per axis (see
 * `state/history.ts`'s `pushEntry` merge - it keeps the very first `before` and the latest
 * `after`, so this works correctly even though every keystroke re-reads "before" from the
 * just-committed doc state).
 */
function nudgeSelected(key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown', shift: boolean) {
  const { doc, selection, updateObjectTransform } = useStore.getState();
  const id = selection.selectedId;
  if (!id) return;
  const existing = doc.objects[id];
  if (!existing) return;

  const step = shift ? NUDGE_STEP_SHIFT_M : NUDGE_STEP_M;
  const [x, y, z] = existing.transform.position;
  const axis: 'x' | 'z' = key === 'ArrowLeft' || key === 'ArrowRight' ? 'x' : 'z';
  const nextX = key === 'ArrowLeft' ? x - step : key === 'ArrowRight' ? x + step : x;
  const nextZ = key === 'ArrowUp' ? z - step : key === 'ArrowDown' ? z + step : z;

  const before = existing.transform;
  const after: Transform = { ...existing.transform, position: [nextX, y, nextZ] };
  updateObjectTransform(id, before, after, `nudge:${id}:${axis}`);
}

function onKeyDown(e: KeyboardEvent): void {
  if (isTypingTarget(e.target)) return;

  // ---------- Ctrl/Cmd combos (checked first so e.g. Ctrl+D doesn't also fall through to a
  // bare-key branch) ----------

  if (isCtrlOrMeta(e) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) useStore.getState().redo();
    else useStore.getState().undo();
    return;
  }
  if (isCtrlOrMeta(e) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    useStore.getState().redo();
    return;
  }
  if (isCtrlOrMeta(e) && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    const id = useStore.getState().selection.selectedId;
    if (id) useStore.getState().duplicateObject(id);
    return;
  }
  if (isCtrlOrMeta(e) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    void flushAutosave();
    return;
  }

  // ---------- bare (unmodified) shortcuts ----------

  if (e.key === '?') {
    const { ui, setShortcutOverlayOpen } = useStore.getState();
    setShortcutOverlayOpen(!ui.shortcutOverlayOpen);
    return;
  }

  if (!isBareKey(e)) return;

  switch (e.key) {
    case 'v':
    case 'V':
      useStore.getState().setActiveTool('select');
      return;
    case 'm':
    case 'M':
      useStore.getState().setActiveTool('measure');
      return;
    case 'a':
    case 'A':
      useStore.getState().setActiveTool('place');
      return;
    case 'Delete':
    case 'Backspace': {
      const id = useStore.getState().selection.selectedId;
      if (id) useStore.getState().removeObject(id);
      return;
    }
    case 'f':
    case 'F': {
      const id = useStore.getState().selection.selectedId;
      requestFrame(id ? 'selection' : 'all');
      return;
    }
    case 'g':
    case 'G':
      useStore.getState().setGridVisible(!useStore.getState().prefs.gridVisible);
      return;
    case 'u':
    case 'U':
      useStore.getState().setUnit(nextUnit(useStore.getState().prefs.unit));
      return;
    case 't':
    case 'T':
      useStore.getState().setXray(!useStore.getState().prefs.xray);
      return;
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'ArrowDown':
      e.preventDefault();
      nudgeSelected(e.key, e.shiftKey);
      return;
    default:
      return;
  }
}

/**
 * Installs the single window-level keydown listener for the app's global shortcut map. Call
 * exactly once from a top-level component (e.g. `App.tsx`) - this hook owns registration/cleanup
 * via `useEffect` with an empty dependency array; it never reads render-time closures, only
 * `useStore.getState()` inside the handler, so it never needs to re-subscribe.
 */
export function useGlobalShortcuts(): void {
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
