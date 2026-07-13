import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Measurement, SceneDoc } from '@/core/types';
import { useStore } from '@/state/store';
import { startAutosave } from './autosave';
import { _resetDbForTests, DB_NAME } from './db';
import * as projectsModule from './projects';
import { loadProject } from './projects';

// vitest.config.ts runs this suite under environment: 'node' (no DOM), but autosave.ts's
// visibilitychange flush touches the real `document` global that only exists in a browser. Rather
// than pull in a full jsdom/happy-dom environment (a new dependency + config surface) for one
// module, this is the minimal EventTarget-based stand-in this file actually exercises:
// addEventListener/removeEventListener/dispatchEvent and a settable `visibilityState`. Node's
// EventTarget/Event globals are real (available since Node 15/18 respectively), so
// dispatchEvent(new Event(...)) behaves identically to a real document for this purpose.
class FakeDocument extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
}

beforeAll(() => {
  if (typeof document === 'undefined') {
    (globalThis as unknown as { document: FakeDocument }).document = new FakeDocument();
  }
});

function makeMeasurement(overrides: Partial<Measurement> = {}): Measurement {
  return { id: 'm1', a: [0, 0, 0], b: [1, 0, 0], createdAt: 1000, ...overrides };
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
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('startAutosave (debounced persistence, real idb instance)', () => {
  it('persists a doc change ~800ms after the last edit, marking saving then saved', async () => {
    const stop = startAutosave();
    await useStore.getState().newProject('Autosave target');
    const projectId = useStore.getState().project.projectId;
    if (!projectId) throw new Error('expected a project to be created');

    // Fake timers are enabled only after the (real-idb-backed, real-timer) setup above, and
    // disabled again before the final idb read below: fake-indexeddb schedules its own internal
    // setTimeout(fn, 0) to dispatch request events, so any idb call made while fake timers are
    // active needs those timers explicitly driven forward (via advance/runOnlyPendingTimersAsync)
    // or it hangs forever.
    //
    // A spy on saveProject, not project.saveState, is what actually observes "has the debounced
    // write fired yet": the store never flips saveState to a 'dirty'/pending value the instant an
    // edit happens (only autosave.ts's persistNow toggles it, 'saving' then 'saved'/'dirty') - so
    // saveState reads 'saved' (left over from newProject) throughout the whole debounce window,
    // which would make it a false signal here. The spy's own mock (never let through to the real
    // implementation) also sidesteps a fake-indexeddb/fake-timers interaction: real idb calls made
    // under `vi.useFakeTimers()` need their internal setTimeout(fn, 0) request-completion hops
    // manually driven forward, and toggling back to real timers mid-transaction can strand an
    // in-flight fake-indexeddb transaction that a subsequent real-timer idb call then blocks on
    // forever - not a product bug, just a fake-timer/fake-indexeddb combination to avoid.
    const saveProjectSpy = vi.spyOn(projectsModule, 'saveProject').mockResolvedValue(undefined);

    vi.useFakeTimers();
    useStore.getState().addMeasurement(makeMeasurement());
    // Nothing persisted yet - still within the debounce window.
    await vi.advanceTimersByTimeAsync(500);
    expect(saveProjectSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(400);
    await vi.runOnlyPendingTimersAsync();
    expect(saveProjectSpy).toHaveBeenCalledTimes(1);
    expect(useStore.getState().project.saveState).toBe('saved');

    const [savedId, savedScene] = saveProjectSpy.mock.calls[0] as [string, SceneDoc];
    expect(savedId).toBe(projectId);
    expect(savedScene.measurements).toHaveLength(1);

    stop();
  });

  it('debounced edits within the window coalesce into a single persisted save (no premature/duplicate writes)', async () => {
    const stop = startAutosave();
    await useStore.getState().newProject('Coalesce target');
    const projectId = useStore.getState().project.projectId;
    if (!projectId) throw new Error('expected a project to be created');

    const saveProjectSpy = vi.spyOn(projectsModule, 'saveProject').mockResolvedValue(undefined);

    vi.useFakeTimers();
    useStore.getState().addMeasurement(makeMeasurement({ id: 'm1' }));
    await vi.advanceTimersByTimeAsync(400);
    useStore.getState().addMeasurement(makeMeasurement({ id: 'm2', a: [0, 0, 0], b: [2, 0, 0] }));
    await vi.advanceTimersByTimeAsync(400);
    // 800ms have elapsed since the FIRST edit, but only 400ms since the second (which reset the
    // debounce) - nothing should have fired yet.
    expect(saveProjectSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(400);
    await vi.runOnlyPendingTimersAsync();
    expect(saveProjectSpy).toHaveBeenCalledTimes(1);

    const [savedId, savedScene] = saveProjectSpy.mock.calls[0] as [string, SceneDoc];
    expect(savedId).toBe(projectId);
    expect(savedScene.measurements).toHaveLength(2);

    stop();
  });

  it('flushes immediately (bypassing the debounce) on visibilitychange to hidden', async () => {
    const stop = startAutosave();
    await useStore.getState().newProject('Visibility target');
    const projectId = useStore.getState().project.projectId;
    if (!projectId) throw new Error('expected a project to be created');

    const saveProjectSpy = vi.spyOn(projectsModule, 'saveProject').mockResolvedValue(undefined);

    vi.useFakeTimers();
    useStore.getState().addMeasurement(makeMeasurement());
    // Well within the debounce window - nothing persisted yet.
    await vi.advanceTimersByTimeAsync(50);
    expect(saveProjectSpy).not.toHaveBeenCalled();

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.runOnlyPendingTimersAsync();
    expect(saveProjectSpy).toHaveBeenCalledTimes(1);

    const [savedId, savedScene] = saveProjectSpy.mock.calls[0] as [string, SceneDoc];
    expect(savedId).toBe(projectId);
    expect(savedScene.measurements).toHaveLength(1);

    stop();
  });

  it("BUG REGRESSION: switching to a new project flushes the outgoing project's pending edit instead of silently dropping it", async () => {
    const stop = startAutosave();
    await useStore.getState().newProject('Project A');
    const projectAId = useStore.getState().project.projectId;
    if (!projectAId) throw new Error('expected project A to exist');

    // An edit that lands inside the 800ms debounce window...
    useStore.getState().addMeasurement(makeMeasurement({ id: 'a-edit' }));

    // ...followed immediately (well under 800ms later, using real timers - no fake-timer
    // sleight of hand) by switching to a brand new project. A naive debounce implementation
    // reads `useStore.getState()` fresh when its timer eventually fires, which by then points at
    // project B's id/doc - so project A's edit is never written anywhere. This must not happen:
    // switching projects has to flush whatever's pending for the project being left first.
    await useStore.getState().newProject('Project B');

    const loadedA = await loadProject(projectAId);
    expect(
      loadedA?.scene.measurements,
      "project A's pending edit must be persisted, not silently dropped on project switch",
    ).toHaveLength(1);

    stop();
  });

  it("BUG REGRESSION: opening an existing project flushes the outgoing project's pending edit", async () => {
    const stop = startAutosave();
    await useStore.getState().newProject('Project A');
    const projectAId = useStore.getState().project.projectId;
    if (!projectAId) throw new Error('expected project A to exist');

    await useStore.getState().newProject('Project B');
    const projectBId = useStore.getState().project.projectId;
    if (!projectBId) throw new Error('expected project B to exist');

    // Switch back to A, make a pending edit, then immediately open B again before the debounce
    // fires.
    await useStore.getState().openProject(projectAId);
    useStore.getState().addMeasurement(makeMeasurement({ id: 'a-edit-2' }));
    await useStore.getState().openProject(projectBId);

    const loadedA = await loadProject(projectAId);
    expect(loadedA?.scene.measurements).toHaveLength(1);

    stop();
  });
});
