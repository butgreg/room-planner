import { describe, expect, it } from 'vitest';
import { renameMeasurementCommand } from './commands';
import {
  createHistoryStack,
  HISTORY_LIMIT,
  type HistoryEntry,
  MERGE_WINDOW_MS,
  popRedo,
  popUndo,
  pushEntry,
} from './history';

function entry(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    command: renameMeasurementCommand('m1', 'a', 'b'),
    selectionBefore: null,
    selectionAfter: 'm1',
    timestamp: 0,
    ...overrides,
  };
}

describe('pushEntry', () => {
  it('accumulates distinct entries onto past and clears future', () => {
    let stack = createHistoryStack();
    stack = pushEntry(stack, entry({ timestamp: 0 }));
    stack = pushEntry(stack, entry({ timestamp: 10_000 })); // outside merge window, same mergeKey
    expect(stack.past).toHaveLength(2);
    expect(stack.future).toHaveLength(0);
  });

  it('coalesces entries sharing a mergeKey within the merge window', () => {
    let stack = createHistoryStack();
    const first = entry({
      command: renameMeasurementCommand('m1', undefined, 'D'),
      timestamp: 0,
    });
    const second = entry({
      command: renameMeasurementCommand('m1', 'D', 'Do'),
      timestamp: MERGE_WINDOW_MS - 1,
      selectionAfter: 'm1',
    });
    stack = pushEntry(stack, first);
    stack = pushEntry(stack, second);
    expect(stack.past).toHaveLength(1);
    // The merged entry keeps the original `before` but the latest `after`.
    expect(stack.past[0]?.command.before).toEqual({ name: undefined });
    expect(stack.past[0]?.command.after).toEqual({ name: 'Do' });
    expect(stack.past[0]?.timestamp).toBe(MERGE_WINDOW_MS - 1);
  });

  it('does not coalesce once the merge window has elapsed', () => {
    let stack = createHistoryStack();
    stack = pushEntry(
      stack,
      entry({ command: renameMeasurementCommand('m1', undefined, 'D'), timestamp: 0 }),
    );
    stack = pushEntry(
      stack,
      entry({
        command: renameMeasurementCommand('m1', 'D', 'Do'),
        timestamp: MERGE_WINDOW_MS + 1,
      }),
    );
    expect(stack.past).toHaveLength(2);
  });

  it('does not coalesce commands with different mergeKeys', () => {
    let stack = createHistoryStack();
    stack = pushEntry(
      stack,
      entry({ command: renameMeasurementCommand('m1', undefined, 'D'), timestamp: 0 }),
    );
    stack = pushEntry(
      stack,
      entry({ command: renameMeasurementCommand('m2', undefined, 'E'), timestamp: 1 }),
    );
    expect(stack.past).toHaveLength(2);
  });

  it('clears future on every push', () => {
    let stack = createHistoryStack();
    stack = pushEntry(stack, entry({ timestamp: 0 }));
    const popped = popUndo(stack);
    expect(popped).not.toBeNull();
    stack = popped ? popped.stack : stack;
    expect(stack.future).toHaveLength(1);
    stack = pushEntry(stack, entry({ timestamp: 20_000 }));
    expect(stack.future).toHaveLength(0);
  });

  it('caps past at HISTORY_LIMIT entries, dropping the oldest', () => {
    let stack = createHistoryStack();
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) {
      stack = pushEntry(
        stack,
        entry({
          command: renameMeasurementCommand(`m${i}`, undefined, 'x'),
          timestamp: i * 10_000,
        }),
      );
    }
    expect(stack.past).toHaveLength(HISTORY_LIMIT);
    expect(stack.past[0]?.command.entityId).toBe('m5');
    expect(stack.past[stack.past.length - 1]?.command.entityId).toBe(`m${HISTORY_LIMIT + 4}`);
  });
});

describe('popUndo / popRedo', () => {
  it('returns null on an empty stack', () => {
    expect(popUndo(createHistoryStack())).toBeNull();
    expect(popRedo(createHistoryStack())).toBeNull();
  });

  it('moves entries between past and future symmetrically', () => {
    let stack = createHistoryStack();
    stack = pushEntry(stack, entry({ timestamp: 0 }));
    stack = pushEntry(stack, entry({ timestamp: 20_000 }));
    expect(stack.past).toHaveLength(2);

    const undone = popUndo(stack);
    expect(undone).not.toBeNull();
    stack = undone ? undone.stack : stack;
    expect(stack.past).toHaveLength(1);
    expect(stack.future).toHaveLength(1);

    const redone = popRedo(stack);
    expect(redone).not.toBeNull();
    stack = redone ? redone.stack : stack;
    expect(stack.past).toHaveLength(2);
    expect(stack.future).toHaveLength(0);
  });
});
