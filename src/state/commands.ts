import type { Measurement, PlacedObject } from '@/core/types';

/**
 * Commands are plain, serializable data - never closures - so the undo/redo stack in
 * `state/history.ts` can be inspected, capped, and coalesced without caring what mutated
 * the doc. A single `applyCommand` reducer patches doc slices:
 *   - `before === null`  -> create (insert `after` as a brand-new entity)
 *   - `after === null`   -> delete (remove the entity; `before` is the snapshot undo restores)
 *   - otherwise          -> merge (`after`/`before` may be partial patches, shallow-merged
 *                           onto the existing entity)
 *
 * This directional symmetry means undo is just `applyCommand(doc, command, 'undo')`, which
 * reads `before`/`after` in reverse - no separate "inverse command" concept is needed.
 */

export type CommandDirection = 'do' | 'undo';

/**
 * The subset of the doc slice any command reducer needs. `state/store.ts`'s `DocSlice`
 * structurally satisfies this. Kept separate here (rather than importing `DocSlice` from
 * `state/store.ts`) so this module never has to import from the store - store.ts imports
 * commands.ts, not the other way around.
 */
export interface CommandDoc {
  measurements: Record<string, Measurement>;
  objects: Record<string, PlacedObject>;
  /**
   * Render/z-order for `objects`, maintained only inside `applyCommand` (never derived) so
   * that undoing a delete can re-insert the entity at its original index instead of just
   * appending it - see `deleteObjectCommand`'s `ObjectSnapshot.index`.
   */
  objectOrder: string[];
}

/** The `{type, entityId, before, after, mergeKey?}` shape every command variant follows. */
export interface EntityCommand<TType extends string, TBefore, TAfter> {
  readonly type: TType;
  readonly entityId: string;
  readonly before: TBefore;
  readonly after: TAfter;
  readonly mergeKey?: string;
}

// ---------- measurement commands ----------

export type CreateMeasurementCommand = EntityCommand<'createMeasurement', null, Measurement>;
export type DeleteMeasurementCommand = EntityCommand<'deleteMeasurement', Measurement, null>;

/** A rename only ever touches the `name` field; `undefined` means "no name set". */
export interface MeasurementNamePatch {
  name: string | undefined;
}

export type RenameMeasurementCommand = EntityCommand<
  'renameMeasurement',
  MeasurementNamePatch,
  MeasurementNamePatch
>;

export type MeasurementCommand =
  | CreateMeasurementCommand
  | DeleteMeasurementCommand
  | RenameMeasurementCommand;

// ---------- object commands ----------

/**
 * `deleteObjectCommand`'s `before` snapshot: the full entity plus its `objectOrder` index
 * at deletion time, so undo re-inserts at the original z-order position rather than
 * appending at the end (append-on-undo would be wrong for delete specifically - see
 * `applyCommand`'s `deleteObject` arm for why `createObject` doesn't need this).
 */
export interface ObjectSnapshot {
  object: PlacedObject;
  index: number;
}

export type CreateObjectCommand = EntityCommand<'createObject', null, PlacedObject>;
export type DeleteObjectCommand = EntityCommand<'deleteObject', ObjectSnapshot, null>;

/**
 * A generic patch command, exactly like `renameMeasurementCommand`: `before`/`after` are
 * partial patches (not full-entity replacements) merged shallowly onto the existing entity.
 * This single command type covers both move/rotate gesture commits (`{transform}` patches)
 * and Inspector ParamForm commits (`{params}` patches) - see `updateObjectCommand`.
 */
export type UpdateObjectCommand = EntityCommand<
  'updateObject',
  Partial<PlacedObject>,
  Partial<PlacedObject>
>;

export type ObjectCommand = CreateObjectCommand | DeleteObjectCommand | UpdateObjectCommand;

export type Command = MeasurementCommand | ObjectCommand;

// ---------- constructors ----------

export function createMeasurementCommand(measurement: Measurement): CreateMeasurementCommand {
  return { type: 'createMeasurement', entityId: measurement.id, before: null, after: measurement };
}

export function deleteMeasurementCommand(measurement: Measurement): DeleteMeasurementCommand {
  return { type: 'deleteMeasurement', entityId: measurement.id, before: measurement, after: null };
}

/**
 * Renames merge within `history.ts`'s merge window: retyping the same measurement's name
 * repeatedly (e.g. one command per keystroke committed on blur-per-character, or a
 * debounced text input) coalesces into a single history entry as long as consecutive
 * commits share this `mergeKey` and land inside the window.
 */
export function renameMeasurementCommand(
  id: string,
  before: string | undefined,
  after: string | undefined,
): RenameMeasurementCommand {
  return {
    type: 'renameMeasurement',
    entityId: id,
    before: { name: before },
    after: { name: after },
    mergeKey: `renameMeasurement:${id}`,
  };
}

export function createObjectCommand(object: PlacedObject): CreateObjectCommand {
  return { type: 'createObject', entityId: object.id, before: null, after: object };
}

/**
 * `index` is the entity's position in `doc.objectOrder` *before* the delete (callers -
 * `state/store.ts`'s `removeObject` - read this via `doc.objectOrder.indexOf(id)` right
 * before dispatching). Undo uses it to splice the entity back into the same slot.
 */
export function deleteObjectCommand(object: PlacedObject, index: number): DeleteObjectCommand {
  return {
    type: 'deleteObject',
    entityId: object.id,
    before: { object, index },
    after: null,
  };
}

/**
 * A shallow patch on the object at `id`. `before`/`after` only need to carry the field(s)
 * actually changing (e.g. `{ transform }` for a move/rotate commit, `{ params }` for a
 * ParamForm commit) - `applyCommand` merges them onto the existing entity, same mechanics as
 * `renameMeasurementCommand`. `mergeKey` is optional so move/rotate gesture commits (one
 * command per gesture, no coalescing) can omit it while typed-input commits pass one to
 * merge retypes within `history.ts`'s `MERGE_WINDOW_MS`.
 */
export function updateObjectCommand(
  id: string,
  before: Partial<PlacedObject>,
  after: Partial<PlacedObject>,
  mergeKey?: string,
): UpdateObjectCommand {
  return mergeKey === undefined
    ? { type: 'updateObject', entityId: id, before, after }
    : { type: 'updateObject', entityId: id, before, after, mergeKey };
}

// ---------- reducer ----------

/**
 * Applies `to` onto `map` at `entityId`, where "to"/"from" are already resolved for the
 * requested direction (see `applyCommand`). Loosely typed on purpose: the public API
 * (`applyCommand`) is the typed boundary, this is just the shared create/delete/merge
 * mechanics reused by every entity kind.
 */
function patchEntityMap<E>(
  map: Record<string, E>,
  entityId: string,
  from: E | Partial<E> | null,
  to: E | Partial<E> | null,
): Record<string, E> {
  if (to === null) {
    if (!(entityId in map)) return map;
    const next = { ...map };
    delete next[entityId];
    return next;
  }
  if (from === null) {
    // A create: `to` must be the full entity, not a partial patch.
    return { ...map, [entityId]: to as E };
  }
  const existing = map[entityId];
  const merged = existing === undefined ? (to as E) : ({ ...existing, ...to } as E);
  return { ...map, [entityId]: merged };
}

/**
 * The single reducer that patches doc slices for every command, in either direction.
 * `direction: 'do'` applies `before -> after`; `'undo'` applies the same command backwards
 * (`after -> before`). Returns `doc` unchanged (same reference) when the command was a
 * no-op (e.g. deleting an entity that's already gone).
 */
export function applyCommand<T extends CommandDoc>(
  doc: T,
  command: Command,
  direction: CommandDirection,
): T {
  switch (command.type) {
    case 'createMeasurement':
    case 'deleteMeasurement':
    case 'renameMeasurement': {
      const from = direction === 'do' ? command.before : command.after;
      const to = direction === 'do' ? command.after : command.before;
      const measurements = patchEntityMap(doc.measurements, command.entityId, from, to);
      if (measurements === doc.measurements) return doc;
      return { ...doc, measurements } as T;
    }
    case 'createObject': {
      // before is always null, after is always the full object - `from`/`to` just pick
      // which end is which for this direction, same as the measurement arms above.
      const from = direction === 'do' ? command.before : command.after;
      const to = direction === 'do' ? command.after : command.before;
      const objects = patchEntityMap(doc.objects, command.entityId, from, to);
      if (objects === doc.objects) return doc;
      const objectOrder =
        direction === 'do'
          ? doc.objectOrder.includes(command.entityId)
            ? doc.objectOrder
            : [...doc.objectOrder, command.entityId]
          : doc.objectOrder.filter((id) => id !== command.entityId);
      return { ...doc, objects, objectOrder } as T;
    }
    case 'deleteObject': {
      // Handled by hand (not `patchEntityMap`) because undo must re-splice into
      // `objectOrder` at the original index, not append at the end.
      if (direction === 'do') {
        if (!(command.entityId in doc.objects)) return doc;
        const objects = { ...doc.objects };
        delete objects[command.entityId];
        const objectOrder = doc.objectOrder.filter((id) => id !== command.entityId);
        return { ...doc, objects, objectOrder } as T;
      }
      if (command.entityId in doc.objects) return doc;
      const objects = { ...doc.objects, [command.entityId]: command.before.object };
      const index = Math.min(Math.max(command.before.index, 0), doc.objectOrder.length);
      const objectOrder = [
        ...doc.objectOrder.slice(0, index),
        command.entityId,
        ...doc.objectOrder.slice(index),
      ];
      return { ...doc, objects, objectOrder } as T;
    }
    case 'updateObject': {
      const from = direction === 'do' ? command.before : command.after;
      const to = direction === 'do' ? command.after : command.before;
      const objects = patchEntityMap(doc.objects, command.entityId, from, to);
      if (objects === doc.objects) return doc;
      return { ...doc, objects } as T;
    }
    default: {
      const exhaustive: never = command;
      return exhaustive;
    }
  }
}
