import { CameraControls } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { Box3, type Object3D, Vector3 } from 'three';
import { isE2eMode } from '@/app/Viewport';
import type { CameraState, Vec3 } from '@/core/types';
import { getScanAsset } from '@/scan/assets';
import { type FrameTarget, registerFrameHandler } from '@/scene/cameraCommands';
import { useStore } from '@/state/store';

// Scratch vectors reused across captures - CLAUDE.md's 60fps discipline bans per-frame
// allocations, and while capture only runs once per settled gesture (not per-frame), there's
// no reason to allocate fresh Vector3s each time either.
const _pos = new Vector3();
const _target = new Vector3();

const CAMERA_EPSILON = 1e-6;

function vecEquals(a: Vec3, b: Vec3): boolean {
  return (
    Math.abs(a[0] - b[0]) < CAMERA_EPSILON &&
    Math.abs(a[1] - b[1]) < CAMERA_EPSILON &&
    Math.abs(a[2] - b[2]) < CAMERA_EPSILON
  );
}

/** Mirrors `scene/InteractionController.tsx`'s `findObjectGroup` - looks up a placed object's
 * per-object group by its `userData.shelvesObjectId` tag under the `'placed-objects'` group. */
function findPlacedObjectGroup(scene: Object3D, objectId: string): Object3D | null {
  const root = scene.getObjectByName('placed-objects');
  if (!root) return null;
  for (const child of root.children) {
    if (child.userData?.shelvesObjectId === objectId) return child;
  }
  return null;
}

/** Everything worth framing for `target === 'all'`: the loaded scan root (if any) plus every
 * placed object. Returns an empty Box3 (`.isEmpty() === true`) if there's nothing to frame. */
function computeAllBox(scene: Object3D): Box3 {
  const box = new Box3();
  const scanId = useStore.getState().doc.scanId;
  if (scanId) {
    const asset = getScanAsset(scanId);
    if (asset) box.expandByObject(asset.root);
  }
  const placedRoot = scene.getObjectByName('placed-objects');
  if (placedRoot) box.expandByObject(placedRoot);
  return box;
}

/** Resolves the Box3 to fit for a `requestFrame` call. `'selection'` falls back to the `'all'`
 * box when nothing is selected or the selected object's group can't be found, per the frame
 * command's contract. */
function computeFrameBox(scene: Object3D, target: FrameTarget): Box3 {
  if (target === 'selection') {
    const selectedId = useStore.getState().selection.selectedId;
    const group = selectedId ? findPlacedObjectGroup(scene, selectedId) : null;
    if (group) {
      const box = new Box3().expandByObject(group);
      if (!box.isEmpty()) return box;
    }
  }
  return computeAllBox(scene);
}

export function CameraRig() {
  const controls = useRef<CameraControls | null>(null);
  const e2e = isE2eMode();
  const three = useThree();
  const threeRef = useRef(three);
  threeRef.current = three;

  // The last camera state this component itself applied to the controls (via restore) or
  // read off them (via capture). Used to recognize "sleep fired because our own setLookAt
  // restore just settled" and skip re-capturing/re-committing that same state, without
  // relying on a boolean latch that could get stuck if a restore happens to be a no-op
  // (target already at rest, so no 'wake'/'sleep' pair ever fires for it).
  const lastKnown = useRef<CameraState | null>(null);

  // Restore: apply a saved camera whenever `doc.camera` changes to something this component
  // didn't itself just capture. `doc.camera` may already be present on mount (idb hydration
  // finished before this component mounted), may arrive slightly later (async boot-restore
  // resolving after first render), or may change again later at runtime when the user switches
  // projects via `state/store.ts`'s `openProject` - all three need the same handling, so this
  // subscribes for the component's whole lifetime rather than unsubscribing after the first
  // value (a project switch is not a "new scan load" and must not be starved of restore).
  // Self-triggered updates (this component's own `handleSleep` -> `setCamera` call) are skipped
  // via the `lastKnown` comparison below - `lastKnown` is set synchronously before `setCamera`
  // is called, and zustand's `subscribeWithSelector` listeners fire synchronously within the
  // same `set()`, so by the time this callback runs for a self-triggered change, `lastKnown`
  // already equals the incoming value and the guard skips re-applying it.
  useEffect(() => {
    const applyCamera = (camera: CameraState) => {
      if (!controls.current) return;
      lastKnown.current = camera;
      controls.current.setLookAt(
        camera.position[0],
        camera.position[1],
        camera.position[2],
        camera.target[0],
        camera.target[1],
        camera.target[2],
        false,
      );
    };

    const initial = useStore.getState().doc.camera;
    if (initial) applyCamera(initial);

    const unsubscribe = useStore.subscribe(
      (s) => s.doc.camera,
      (camera) => {
        if (!camera) return;
        if (
          lastKnown.current &&
          vecEquals(lastKnown.current.position, camera.position) &&
          vecEquals(lastKnown.current.target, camera.target)
        ) {
          return;
        }
        applyCamera(camera);
      },
    );
    return unsubscribe;
  }, []);

  // Capture: commit the settled camera pose once per gesture. `'sleep'` (camera-controls'
  // "the camera just stopped moving" event) reliably fires exactly once per settle for every
  // input path - drag-release-then-damp, wheel-zoom-then-damp, and even instant e2e-mode
  // moves (smoothTime 0 still produces one wake/sleep pair, just within a single frame) -
  // so it alone covers every case `'controlend'` would (drag/touch) plus the wheel-zoom case
  // `'controlend'` misses, with no separate debounce needed since the underlying event is
  // already single-shot per transition.
  const handleSleep = () => {
    if (!controls.current) return;
    controls.current.getPosition(_pos);
    controls.current.getTarget(_target);
    const position: Vec3 = [_pos.x, _pos.y, _pos.z];
    const target: Vec3 = [_target.x, _target.y, _target.z];

    // Guards the feedback loop: a restore's own setLookAt eventually settles and fires
    // 'sleep' too, but the resulting pose matches what we just applied, so skip re-committing
    // it back into the store.
    if (
      lastKnown.current &&
      vecEquals(lastKnown.current.position, position) &&
      vecEquals(lastKnown.current.target, target)
    ) {
      return;
    }

    const camera: CameraState = { position, target };
    lastKnown.current = camera;
    useStore.getState().setCamera(camera);
  };

  // Frame-to-fit: registers this component's `fitToBox` implementation on
  // `scene/cameraCommands.ts` for `app/shortcuts.ts`'s `F` key (and any other future caller) to
  // drive via `requestFrame`. Unregisters on unmount so a stale handler never survives a remount.
  // `scene.updateMatrixWorld(true)` is required here (unlike most of this file) because this runs
  // in direct response to a keypress, outside r3f's render loop, and `expandByObject` reads each
  // object's already-computed `matrixWorld` rather than recomputing it - CLAUDE.md's dolly-to-
  // cursor/fitToBox camera decision.
  useEffect(() => {
    const unregister = registerFrameHandler((target) => {
      const controlsImpl = controls.current;
      const scene = threeRef.current.scene;
      if (!controlsImpl) return;
      scene.updateMatrixWorld(true);
      const box = computeFrameBox(scene, target);
      if (box.isEmpty()) return;
      // CameraControls' own `transitionstart`/`update`/`wake` event handlers already call
      // r3f's `invalidate()` internally (verified in @react-three/drei's CameraControls.js), so
      // no separate invalidate() call is needed here - fitToBox always fires at least one of
      // those events, instant or not.
      void controlsImpl.fitToBox(box, !e2e);
    });
    return unregister;
  }, [e2e]);

  return (
    <CameraControls
      ref={controls}
      makeDefault
      minDistance={0.5}
      maxDistance={50}
      azimuthRotateSpeed={0.6}
      polarRotateSpeed={0.6}
      onSleep={handleSleep}
      {...(e2e ? { smoothTime: 0, draggingSmoothTime: 0 } : {})}
    />
  );
}
