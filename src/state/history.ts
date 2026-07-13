import type { Command } from './commands';

/**
 * One undo-stack entry: the command plus the selection state to restore on undo/redo.
 * Selection is tracked alongside the command (rather than derived from it) because the
 * right `selectedId` is a UI/selection-slice decision the command itself doesn't encode
 * (e.g. "select the newly created measurement", "deselect on delete").
 */
export interface HistoryEntry {
  readonly command: Command;
  readonly selectionBefore: string | null;
  readonly selectionAfter: string | null;
  readonly timestamp: number;
}

export interface HistoryStack {
  readonly past: readonly HistoryEntry[];
  readonly future: readonly HistoryEntry[];
}

export const HISTORY_LIMIT = 100;
export const MERGE_WINDOW_MS = 1000;

export function createHistoryStack(): HistoryStack {
  return { past: [], future: [] };
}

/**
 * Pushes a freshly-executed entry onto the stack, always clearing `future` (a fresh action
 * invalidates any redo chain). If the new entry's command shares a `mergeKey` with the
 * current top-of-stack entry and lands within `MERGE_WINDOW_MS` of it, the two coalesce into
 * a single entry - this is what lets rapid retypes of the same field commit as one history
 * step instead of one per keystroke. The merge window slides forward on every keystroke:
 * the merged entry keeps the original `before`/`selectionBefore` but the new `after`/
 * `selectionAfter`/`timestamp`, so a pause longer than the window starts a fresh entry.
 *
 * `entry.timestamp` is caller-supplied (never read internally via `Date.now()`) so this
 * module stays deterministic and trivially testable.
 */
export function pushEntry(stack: HistoryStack, entry: HistoryEntry): HistoryStack {
  const top = stack.past[stack.past.length - 1];
  if (
    top !== undefined &&
    entry.command.mergeKey !== undefined &&
    top.command.mergeKey === entry.command.mergeKey &&
    entry.timestamp - top.timestamp <= MERGE_WINDOW_MS
  ) {
    const merged: HistoryEntry = {
      command: { ...top.command, after: entry.command.after } as Command,
      selectionBefore: top.selectionBefore,
      selectionAfter: entry.selectionAfter,
      timestamp: entry.timestamp,
    };
    return { past: [...stack.past.slice(0, -1), merged], future: [] };
  }
  const past = [...stack.past, entry];
  return {
    past: past.length > HISTORY_LIMIT ? past.slice(past.length - HISTORY_LIMIT) : past,
    future: [],
  };
}

export interface PopResult {
  readonly stack: HistoryStack;
  readonly entry: HistoryEntry;
}

/** Pops the most recent entry off `past` onto `future`. Null when there is nothing to undo. */
export function popUndo(stack: HistoryStack): PopResult | null {
  const entry = stack.past[stack.past.length - 1];
  if (entry === undefined) return null;
  return {
    entry,
    stack: { past: stack.past.slice(0, -1), future: [...stack.future, entry] },
  };
}

/** Pops the most recent entry off `future` back onto `past`. Null when there is nothing to redo. */
export function popRedo(stack: HistoryStack): PopResult | null {
  const entry = stack.future[stack.future.length - 1];
  if (entry === undefined) return null;
  return {
    entry,
    stack: { past: [...stack.past, entry], future: stack.future.slice(0, -1) },
  };
}
