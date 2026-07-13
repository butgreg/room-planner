// Thin r3f adapter for every tool machine (`interaction/machines/{measure,calibrate,level,place,
// selectMove}.ts`). This is the ONLY place that touches real pointer events, the DOM, BVH
// raycasts, CameraControls, the parametric registry, or dispatches store commands for these tools
// - the machines themselves stay pure, React/DOM-free reducers (see CLAUDE.md's purity boundary
// invariant). Renders nothing; it only wires events.
//
// Gesture shape while a P2 tool (measure/calibrate/level) OR the place tool is active: every
// pointerdown disables CameraControls and captures the pointer (the tool owns the gesture
// unconditionally). On pointerup, CameraControls is re-enabled; if the pointerdown-to-pointerup
// movement stayed within the 4px click-vs-drag threshold (`interaction/gestures.ts`), the
// completed click is fed to the active tool's machine. A drag places no point - it just
// re-enables the camera, which never moved because it was disabled for the gesture's duration.
// Hover (pointermove with no button held) always feeds the machine too, for the rubber-band/
// cursor/ghost preview.
//
// The `select` tool is different: pointerdown ownership is *arbitrated* first (`gestures.ts`'s
// `arbitratePointerDown`, fed by `raycastObjects` below) - a hit on a placed object (or its
// rotate-ring handle) captures the pointer and disables CameraControls exactly like the tools
// above; a miss leaves CameraControls alone entirely (it owns the gesture, orbiting/panning as
// normal) and this controller only tracks the down/up screen position itself, so a plain click on
// empty space can still deselect.
//
// Per the 60fps discipline (CLAUDE.md invariant #4), every effect that's just visual feedback
// writes straight to `state/transient.ts`, and select/move drags additionally mutate the dragged
// object's `Object3D` directly on every pointermove; only measurement/object creation, calibrate/
// level's scan-normalization updates, and move/rotate commits touch the (React-visible) main
// store, at most once per completed gesture.
//
// ---------- placed-object scene contract (for rendering-engineer's `PlacedObjects.tsx` /
// `RotateRing.tsx`) ----------
// `raycastObjects` below (and the direct-mutation drag path) expect:
//   - a single group named `'placed-objects'` somewhere in the scene, containing one child group
//     per placed object, each tagged `userData.shelvesObjectId = object.id`. This is what gets
//     raycast-tested for pointerdown arbitration AND is the exact `Object3D` this controller
//     mutates `.position`/`.quaternion` on directly during a move/rotate drag - so nothing else
//     should also be driving that group's transform outside of `PlacedObjectView`'s normal
//     store-driven render (see `mathUtils.ts`'s rotate-ring geometry contract for the ring
//     specifically).
//   - the rotate-ring mesh (only rendered/raycastable while its object is selected) is a
//     descendant of that same per-object group, additionally tagged
//     `userData.shelvesPart = 'rotate-ring'`. Every other descendant is implicitly a `'body'` hit
//     - no tagging needed on ordinary meshes.

import { useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import type { Object3D } from 'three';
import { Quaternion, Raycaster, Vector2, Vector3 } from 'three';
import { newMeasurementId, newObjectId } from '@/core/ids';
import type {
  Measurement,
  PlacedObject,
  Quat,
  ScanNormalization,
  Transform,
  Vec3,
} from '@/core/types';
import {
  arbitratePointerDown,
  isClick,
  nextEscTarget,
  type PointerPoint,
} from '@/interaction/gestures';
import {
  type CalibrateEffect,
  type CalibrateEvent,
  type CalibrateState,
  createCalibrateMachine,
  initialCalibrateState,
} from '@/interaction/machines/calibrate';
import {
  createLevelMachine,
  initialLevelState,
  type LevelEffect,
  type LevelEvent,
  type LevelState,
} from '@/interaction/machines/level';
import {
  createMeasureMachine,
  initialMeasureState,
  type MeasureEffect,
  type MeasureEvent,
  type MeasureState,
} from '@/interaction/machines/measure';
import {
  createPlaceMachine,
  initialPlaceState,
  type PlaceEffect,
  type PlaceEvent,
  type PlaceState,
} from '@/interaction/machines/place';
import {
  createSelectMoveMachine,
  initialSelectMoveState,
  type Pose,
  type SelectMoveEffect,
  type SelectMoveEvent,
  type SelectMoveState,
} from '@/interaction/machines/selectMove';
import { quaternionToYaw, yawToQuaternion } from '@/interaction/mathUtils';
import type { ObjectRaycastHit, RaycastFn, RaycastObjectsFn } from '@/interaction/raycast';
import type { SnapContext, SnapNeighbor } from '@/interaction/snapping';
import { getScanAsset } from '@/scan/assets';
import { applyNormalizationTransform } from '@/scan/pipeline/ingest';
import { boundingSizeForObject } from '@/scene/objectDims';
import { type ToolMode, useStore } from '@/state/store';
import { resetToolTransients, transientStore } from '@/state/transient';

type P2Tool = 'measure' | 'calibrate' | 'level';

function isP2Tool(tool: ToolMode): tool is P2Tool {
  return tool === 'measure' || tool === 'calibrate' || tool === 'level';
}

function vecToTuple(v: Vector3): Vec3 {
  return [v.x, v.y, v.z];
}

function quatToTuple(q: Quaternion): Quat {
  return [q.x, q.y, q.z, q.w];
}

function tupleToVec(v: Vec3): Vector3 {
  return new Vector3(v[0], v[1], v[2]);
}

function tupleToQuat(q: Quat): Quaternion {
  return new Quaternion(q[0], q[1], q[2], q[3]);
}

/** A ref-controlled interface with just `.enabled`, which is all we need from drei's
 * `CameraControls` (the r3f store types `state.controls` loosely as `THREE.EventDispatcher`). */
interface EnableToggle {
  enabled: boolean;
}

export function InteractionController() {
  const three = useThree();
  const threeRef = useRef(three);
  threeRef.current = three;

  // This effect intentionally runs once (empty deps); it reads live values via threeRef.current /
  // useStore.getState() inside the event handlers, never render-time closures.
  useEffect(() => {
    const canvas = threeRef.current.gl.domElement;
    const raycaster = new Raycaster();

    // ---------- raycasting (injected into every machine, per the purity boundary) ----------

    const raycastScan: RaycastFn = (origin, direction) => {
      const scanId = useStore.getState().doc.scanId;
      if (!scanId) return null;
      const asset = getScanAsset(scanId);
      if (!asset) return null;
      raycaster.set(origin, direction);
      raycaster.firstHitOnly = true;
      const hits = raycaster.intersectObject(asset.root, true);
      const hit = hits[0];
      if (!hit?.face) return null;
      const worldNormal = hit.face.normal
        .clone()
        .transformDirection(hit.object.matrixWorld)
        .normalize();
      return { point: hit.point.clone(), normal: worldNormal, objectId: hit.object.uuid };
    };

    /** Raycasts against placed-object meshes (+ the selected object's rotate ring), never the
     * scan - see this module's "placed-object scene contract" doc comment above.
     *
     * `THREE.Raycaster` does NOT skip invisible objects on its own (verified against this repo's
     * own three.js: `Raycaster`'s internal `intersect()` only checks `object.layers`, never
     * `object.visible` - a common misconception). This matters here specifically because
     * `SelectionFootprint`/`RotateRing` (see those files' header comments) are now ALWAYS mounted
     * per placed object, toggling `visible` rather than being conditionally rendered, so every hit
     * from `intersectObjects` below must be walked back up to `root` checking `.visible` at each
     * ancestor - otherwise a deselected object's invisible rotate-ring/footprint would still be
     * clickable, silently rotating/selecting an object the user never interacted with. */
    const isVisibleUpTo = (object: Object3D, stopAt: Object3D): boolean => {
      let node: Object3D | null = object;
      while (node && node !== stopAt) {
        if (!node.visible) return false;
        node = node.parent;
      }
      return true;
    };

    const raycastObjects: RaycastObjectsFn = (origin, direction) => {
      const root = threeRef.current.scene.getObjectByName('placed-objects');
      if (!root) return null;
      raycaster.set(origin, direction);
      raycaster.firstHitOnly = true;
      const hits = raycaster.intersectObjects(root.children, true);
      const hit = hits.find((h) => isVisibleUpTo(h.object, root));
      if (!hit) return null;

      let node: Object3D | null = hit.object;
      let part: ObjectRaycastHit['part'] = 'body';
      let objectId: string | null = null;
      while (node) {
        if (node.userData?.shelvesPart === 'rotate-ring') part = 'rotate-ring';
        if (typeof node.userData?.shelvesObjectId === 'string') {
          objectId = node.userData.shelvesObjectId as string;
          break;
        }
        node = node.parent;
      }
      if (!objectId) return null;

      const normal = hit.face
        ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize()
        : new Vector3(0, 1, 0);
      return { objectId, part, point: hit.point.clone(), normal };
    };

    function findObjectGroup(objectId: string): Object3D | null {
      const root = threeRef.current.scene.getObjectByName('placed-objects');
      if (!root) return null;
      for (const child of root.children) {
        if (child.userData?.shelvesObjectId === objectId) return child;
      }
      return null;
    }

    function pointerToRay(
      clientX: number,
      clientY: number,
    ): { origin: Vector3; direction: Vector3 } {
      const { camera, gl } = threeRef.current;
      const rect = gl.domElement.getBoundingClientRect();
      const ndc = new Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      return { origin: raycaster.ray.origin.clone(), direction: raycaster.ray.direction.clone() };
    }

    /** Every other placed object's footprint, in the plain-data shape `snapping.ts` needs -
     * `excludeId` omits the object currently being dragged (never snap an object against
     * itself). */
    function computeNeighbors(excludeId: string | null): SnapNeighbor[] {
      const { doc } = useStore.getState();
      return doc.objectOrder
        .filter((id) => id !== excludeId)
        .map((id) => doc.objects[id])
        .filter((o): o is PlacedObject => !!o)
        .map((o) => ({
          id: o.id,
          position: tupleToVec(o.transform.position),
          yaw: quaternionToYaw(tupleToQuat(o.transform.rotation)),
          dims: boundingSizeForObject(o),
        }));
    }

    function buildSnapContext(excludeId: string | null, altKey: boolean): SnapContext {
      const { prefs } = useStore.getState();
      return {
        raycastWalls: raycastScan,
        neighbors: computeNeighbors(excludeId),
        gridSize: prefs.snapGrid,
        altSuspend: altKey,
      };
    }

    // ---------- per-tool machine instances + mutable state (machine state lives here, not React) ----------

    const measureReduce = createMeasureMachine(raycastScan);
    const calibrateReduce = createCalibrateMachine(raycastScan);
    const levelReduce = createLevelMachine(raycastScan);
    const placeReduce = createPlaceMachine(raycastScan);
    const selectMoveReduce = createSelectMoveMachine();

    let measureState: MeasureState = initialMeasureState;
    let calibrateState: CalibrateState = initialCalibrateState;
    let levelState: LevelState = initialLevelState;
    let placeState: PlaceState = initialPlaceState;
    let selectMoveState: SelectMoveState = initialSelectMoveState;

    function hasActiveGesture(): boolean {
      const tool = useStore.getState().tool.activeTool;
      if (tool === 'measure') return measureState.phase !== 'idle';
      if (tool === 'calibrate') return calibrateState.phase !== 'idle';
      if (tool === 'level') return levelState.phase !== 'idle';
      if (tool === 'select') return selectMoveState.phase !== 'idle';
      // Any Esc while the place tool is active cancels placement mode outright (there's no
      // separate "selection" concept while placing) - see the module's Esc-cascade note.
      if (tool === 'place') return true;
      return false;
    }

    // ---------- scan normalization application (calibrate/level -> doc.scan.normalization) ----------

    function applyNormalizationPatch(patch: Partial<ScanNormalization>): void {
      const { doc } = useStore.getState();
      const scanId = doc.scanId;
      const scan = doc.scan;
      if (!scanId || !scan) return;
      const asset = getScanAsset(scanId);
      if (!asset) return;

      const nextNormalization: ScanNormalization = { ...scan.normalization, ...patch };
      applyNormalizationTransform(asset.root, nextNormalization);
      useStore.getState().setScanNormalization(nextNormalization);
      threeRef.current.invalidate();
    }

    function applyCalibrationResult(
      effect: Extract<CalibrateEffect, { type: 'apply-calibration' }>,
    ): void {
      const { doc } = useStore.getState();
      const scanId = doc.scanId;
      const scan = doc.scan;
      if (!scanId || !scan) return;
      const asset = getScanAsset(scanId);
      if (!asset) return;

      // Raw scan-local coordinates: invert the CURRENT (pre-calibration) transform, since that's
      // the transform the picked world points were produced under.
      asset.root.updateMatrixWorld(true);
      const rawA = asset.root.worldToLocal(effect.a.clone());
      const rawB = asset.root.worldToLocal(effect.b.clone());

      applyNormalizationPatch({
        unitScale: scan.normalization.unitScale * effect.scaleFactor,
        unitConfidence: 'high',
        calibration: {
          pointA: vecToTuple(rawA),
          pointB: vecToTuple(rawB),
          knownDistance: effect.knownDistance,
          appliedAt: Date.now(),
        },
      });
    }

    function applyLevelResult(effect: Extract<LevelEffect, { type: 'apply-level' }>): void {
      const { doc } = useStore.getState();
      const scanId = doc.scanId;
      const scan = doc.scan;
      if (!scanId || !scan) return;
      const asset = getScanAsset(scanId);
      if (!asset) return;

      asset.root.updateMatrixWorld(true);

      // Re-derive the plane in the "up-corrected, pre-level, pre-scale" frame - the same frame
      // `floorY`/`centerXZ` already live in (see scan/pipeline/orient.ts) and the frame
      // `levelQuaternion` composes onto (see ingest.ts's `applyNormalizationTransform`:
      // `combined = levelQuat * upQuat`) - rather than reusing the world-space normal the pure
      // machine computed, which is expressed in the (possibly still-tilted) current world frame.
      const upCorrection = scan.normalization.upCorrection;
      const correctedPoints = effect.points.map((worldPoint) => {
        const raw = asset.root.worldToLocal(worldPoint.clone());
        return upCorrection === 'z-to-y' ? new Vector3(raw.x, raw.z, -raw.y) : raw;
      }) as [Vector3, Vector3, Vector3];

      const [c0, c1, c2] = correctedPoints;
      const correctedNormal = c1.clone().sub(c0).cross(c2.clone().sub(c0)).normalize();
      if (correctedNormal.y < 0) correctedNormal.negate();

      const levelQuaternion = new Quaternion().setFromUnitVectors(
        correctedNormal,
        new Vector3(0, 1, 0),
      );
      const floorY = (c0.y + c1.y + c2.y) / 3;

      applyNormalizationPatch({
        levelQuaternion: [
          levelQuaternion.x,
          levelQuaternion.y,
          levelQuaternion.z,
          levelQuaternion.w,
        ],
        floorY,
      });
    }

    // ---------- TEMPORARY stopgap: the calibrate tool needs a typed known-distance input, which
    // is a real modal UI (ui/) concern not yet built. `window.prompt` keeps the tool genuinely
    // usable/testable end-to-end in the meantime; swapping it for a proper inline input only
    // touches this one function, never the machine or the store. ----------

    function requestKnownDistance(rawDistance: number): void {
      // Deferred off the current call stack - `window.prompt` is a blocking, reentrant-unsafe
      // call and this effect is itself running inside a `reduce()` call.
      queueMicrotask(async () => {
        const unit = useStore.getState().prefs.unit;
        const input = window.prompt(`Known distance (raw ${rawDistance.toFixed(3)}):`);
        if (input === null) {
          dispatchCalibrate({ type: 'cancel' });
          return;
        }
        const { parseLength } = await import('@/core/units');
        const meters = parseLength(input, unit);
        if (meters === null) {
          window.alert(`Could not parse "${input}" as a length.`);
          dispatchCalibrate({ type: 'cancel' });
          return;
        }
        dispatchCalibrate({ type: 'distance-entered', meters });
      });
    }

    // ---------- effect appliers: transient writes for hover/ghost/rubber-band, store dispatch
    // for the one commit-per-gesture commands ----------

    function applyMeasureEffects(effects: MeasureEffect[]): void {
      for (const effect of effects) {
        switch (effect.type) {
          case 'cursor':
            transientStore.setState({
              measureCursor: effect.hit
                ? {
                    point: vecToTuple(effect.hit.point),
                    normal: vecToTuple(effect.hit.normal),
                    valid: true,
                  }
                : null,
            });
            break;
          case 'ghost-a':
            transientStore.setState({
              measureGhostA: effect.point ? vecToTuple(effect.point) : null,
            });
            break;
          case 'rubber-band':
            transientStore.setState({
              measureRubberBandEnd: effect.point ? vecToTuple(effect.point) : null,
            });
            break;
          case 'create-measurement': {
            const measurement: Measurement = {
              id: newMeasurementId(),
              a: vecToTuple(effect.a),
              b: vecToTuple(effect.b),
              createdAt: Date.now(),
            };
            useStore.getState().addMeasurement(measurement);
            break;
          }
          case 'cancelled':
            break;
          default: {
            const exhaustive: never = effect;
            void exhaustive;
          }
        }
      }
    }

    function applyCalibrateEffects(effects: CalibrateEffect[]): void {
      for (const effect of effects) {
        switch (effect.type) {
          case 'cursor':
            transientStore.setState({
              calibrateCursor: effect.hit
                ? {
                    point: vecToTuple(effect.hit.point),
                    normal: vecToTuple(effect.hit.normal),
                    valid: true,
                  }
                : null,
            });
            break;
          case 'point-a':
            transientStore.setState({
              calibratePoints: effect.point ? [vecToTuple(effect.point)] : [],
            });
            break;
          case 'point-b':
            transientStore.setState((s) => ({
              calibratePoints: effect.point
                ? [...s.calibratePoints.slice(0, 1), vecToTuple(effect.point)]
                : [],
            }));
            break;
          case 'rubber-band':
            transientStore.setState({
              calibrateRubberBandEnd: effect.point ? vecToTuple(effect.point) : null,
            });
            break;
          case 'request-distance-input':
            requestKnownDistance(effect.rawDistance);
            break;
          case 'apply-calibration':
            applyCalibrationResult(effect);
            break;
          case 'invalid-points':
            console.warn('[calibrate] picked points are too close together to calibrate from.');
            break;
          case 'cancelled':
            break;
          default: {
            const exhaustive: never = effect;
            void exhaustive;
          }
        }
      }
    }

    function applyLevelEffects(effects: LevelEffect[]): void {
      for (const effect of effects) {
        switch (effect.type) {
          case 'cursor':
            transientStore.setState({
              levelCursor: effect.hit
                ? {
                    point: vecToTuple(effect.hit.point),
                    normal: vecToTuple(effect.hit.normal),
                    valid: true,
                  }
                : null,
            });
            break;
          case 'points':
            transientStore.setState({ levelPoints: effect.points.map(vecToTuple) });
            break;
          case 'apply-level':
            applyLevelResult(effect);
            break;
          case 'degenerate-points':
            console.warn(
              '[level] the last 3 picked points are collinear; pick a non-collinear point.',
            );
            break;
          case 'cancelled':
            break;
          default: {
            const exhaustive: never = effect;
            void exhaustive;
          }
        }
      }
    }

    function applyPlaceEffects(effects: PlaceEffect[]): void {
      for (const effect of effects) {
        switch (effect.type) {
          case 'ghost': {
            const ghost = effect.ghost;
            transientStore.setState({
              placementGhost: ghost
                ? {
                    position: vecToTuple(ghost.position),
                    rotation: quatToTuple(yawToQuaternion(ghost.yaw)),
                    mount: ghost.mount,
                    valid: ghost.valid,
                    snappedTo: ghost.snappedTo,
                  }
                : null,
            });
            break;
          }
          case 'place': {
            // Assembling the full `PlacedObject` (id, typeId/params or assetRef/dims, name) is
            // deliberately NOT the pure machine's job - see place.ts's module doc. `pendingPlacement`
            // is the seam described in state/transient.ts until the catalog drawer lands.
            const pending = transientStore.getState().pendingPlacement;
            if (!pending) break;
            const transform: Transform = {
              position: vecToTuple(effect.position),
              rotation: quatToTuple(yawToQuaternion(effect.yaw)),
              scale: [1, 1, 1],
            };
            const id = newObjectId();
            const object: PlacedObject =
              pending.kind === 'parametric'
                ? {
                    kind: 'parametric',
                    id,
                    name: pending.name,
                    typeId: pending.typeId,
                    params: pending.params,
                    transform,
                    mount: effect.mount,
                    visible: true,
                  }
                : {
                    kind: 'asset',
                    id,
                    name: pending.name,
                    assetRef: pending.assetRef,
                    dims: pending.boundingSize,
                    transform,
                    mount: effect.mount,
                    visible: true,
                  };
            useStore.getState().addObject(object);
            break;
          }
          case 'exit-place-tool':
            useStore.getState().setActiveTool('select');
            break;
          case 'cancelled':
            break;
          default: {
            const exhaustive: never = effect;
            void exhaustive;
          }
        }
      }
    }

    // ---------- select/move/rotate drag bookkeeping: the dragged Object3D is the source of
    // truth during the gesture (60fps discipline) - these refs track which one and its pre-drag
    // transform, for direct mutation and for `revert`. ----------

    let dragGroup: Object3D | null = null;
    let dragObjectId: string | null = null;
    let dragBeforeTransform: Transform | null = null;

    function endDrag(): void {
      dragGroup = null;
      dragObjectId = null;
      dragBeforeTransform = null;
      transientStore.setState({ isDragging: false, dragPose: null });
    }

    function poseToTransform(pose: Pose, scale: Vec3): Transform {
      return {
        position: vecToTuple(pose.position),
        rotation: quatToTuple(yawToQuaternion(pose.yaw)),
        scale,
      };
    }

    function applySelectMoveEffects(effects: SelectMoveEffect[]): void {
      for (const effect of effects) {
        switch (effect.type) {
          case 'select':
            useStore.getState().setSelected(effect.objectId);
            break;
          case 'transient-move': {
            if (dragGroup)
              dragGroup.position.set(effect.position.x, effect.position.y, effect.position.z);
            transientStore.setState({
              isDragging: true,
              dragPose:
                dragGroup && dragObjectId
                  ? {
                      objectId: dragObjectId,
                      position: vecToTuple(effect.position),
                      rotation: quatToTuple(dragGroup.quaternion),
                      snappedTo: effect.snappedTo,
                    }
                  : null,
            });
            break;
          }
          case 'transient-rotate': {
            const quat = yawToQuaternion(effect.yaw);
            if (dragGroup) dragGroup.quaternion.copy(quat);
            transientStore.setState({
              isDragging: true,
              dragPose:
                dragGroup && dragObjectId
                  ? {
                      objectId: dragObjectId,
                      position: vecToTuple(dragGroup.position),
                      rotation: quatToTuple(quat),
                      snappedTo: null,
                    }
                  : null,
            });
            break;
          }
          case 'commit-move':
          case 'commit-rotate': {
            const existing = useStore.getState().doc.objects[effect.objectId];
            if (existing) {
              const before = poseToTransform(effect.before, existing.transform.scale);
              const after = poseToTransform(effect.after, existing.transform.scale);
              useStore.getState().updateObjectTransform(effect.objectId, before, after);
            }
            endDrag();
            break;
          }
          case 'revert': {
            if (dragGroup && dragBeforeTransform) {
              const pos = dragBeforeTransform.position;
              dragGroup.position.set(pos[0], pos[1], pos[2]);
              dragGroup.quaternion.copy(tupleToQuat(dragBeforeTransform.rotation));
            }
            endDrag();
            break;
          }
          case 'cancelled':
            break;
          default: {
            const exhaustive: never = effect;
            void exhaustive;
          }
        }
      }
    }

    // ---------- machine drivers ----------

    function dispatchMeasure(event: MeasureEvent): void {
      const result = measureReduce(measureState, event);
      measureState = result.state;
      applyMeasureEffects(result.effects);
      threeRef.current.invalidate();
    }

    function dispatchCalibrate(event: CalibrateEvent): void {
      const result = calibrateReduce(calibrateState, event);
      calibrateState = result.state;
      applyCalibrateEffects(result.effects);
      threeRef.current.invalidate();
    }

    function dispatchLevel(event: LevelEvent): void {
      const result = levelReduce(levelState, event);
      levelState = result.state;
      applyLevelEffects(result.effects);
      threeRef.current.invalidate();
    }

    function dispatchPlace(event: PlaceEvent): void {
      const result = placeReduce(placeState, event);
      placeState = result.state;
      applyPlaceEffects(result.effects);
      threeRef.current.invalidate();
    }

    function dispatchSelectMove(event: SelectMoveEvent): void {
      const result = selectMoveReduce(selectMoveState, event);
      selectMoveState = result.state;
      applySelectMoveEffects(result.effects);
      threeRef.current.invalidate();
    }

    function dispatchPointerMove(tool: P2Tool, ray: { origin: Vector3; direction: Vector3 }): void {
      const event = { type: 'pointer-move' as const, ...ray };
      if (tool === 'measure') dispatchMeasure(event);
      else if (tool === 'calibrate') dispatchCalibrate(event);
      else dispatchLevel(event);
    }

    function dispatchClick(tool: P2Tool, ray: { origin: Vector3; direction: Vector3 }): void {
      const event = { type: 'click' as const, ...ray };
      if (tool === 'measure') dispatchMeasure(event);
      else if (tool === 'calibrate') dispatchCalibrate(event);
      else dispatchLevel(event);
    }

    function cancelActiveTool(): void {
      const tool = useStore.getState().tool.activeTool;
      if (tool === 'measure') dispatchMeasure({ type: 'cancel' });
      else if (tool === 'calibrate') dispatchCalibrate({ type: 'cancel' });
      else if (tool === 'level') dispatchLevel({ type: 'cancel' });
      else if (tool === 'select') dispatchSelectMove({ type: 'cancel' });
      else if (tool === 'place') {
        dispatchPlace({ type: 'cancel' });
        useStore.getState().setActiveTool('select');
      }
      resetToolTransients();
    }

    // ---------- select tool: pointerdown arbitration ----------

    let selectPointerDown: PointerPoint | null = null;
    let selectGestureOwnsPointer = false;

    function onSelectPointerDown(e: PointerEvent): void {
      const ray = pointerToRay(e.clientX, e.clientY);
      const arbitration = arbitratePointerDown(ray.origin, ray.direction, raycastObjects);
      selectPointerDown = { x: e.clientX, y: e.clientY };

      if (arbitration.owner !== 'object' || !arbitration.hit) {
        selectGestureOwnsPointer = false;
        return; // CameraControls owns this gesture untouched.
      }
      const hit = arbitration.hit;

      const group = findObjectGroup(hit.objectId);
      const existing = useStore.getState().doc.objects[hit.objectId];
      if (!group || !existing) {
        // raycastObjects and the doc disagree (shouldn't happen) - degrade to "camera owns it"
        // rather than getting stuck with an armed gesture that has nothing to drive.
        selectGestureOwnsPointer = false;
        return;
      }

      selectGestureOwnsPointer = true;
      canvas.setPointerCapture(e.pointerId);
      setControlsEnabled(false);

      dragGroup = group;
      dragObjectId = hit.objectId;
      dragBeforeTransform = existing.transform;

      const objectPose: Pose = {
        position: tupleToVec(existing.transform.position),
        yaw: quaternionToYaw(tupleToQuat(existing.transform.rotation)),
      };

      dispatchSelectMove({
        type: 'pointer-down',
        screen: { x: e.clientX, y: e.clientY },
        origin: ray.origin,
        direction: ray.direction,
        hit,
        objectPose,
        boundingSize: boundingSizeForObject(existing),
      });
    }

    function onSelectPointerMove(e: PointerEvent): void {
      if (selectMoveState.phase !== 'grab') return;
      const ray = pointerToRay(e.clientX, e.clientY);
      dispatchSelectMove({
        type: 'pointer-move',
        screen: { x: e.clientX, y: e.clientY },
        origin: ray.origin,
        direction: ray.direction,
        shift: e.shiftKey,
        snapContext: buildSnapContext(dragObjectId, e.altKey),
      });
    }

    function onSelectPointerUp(e: PointerEvent): void {
      const down = selectPointerDown;
      selectPointerDown = null;

      if (selectGestureOwnsPointer) {
        selectGestureOwnsPointer = false;
        if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
        setControlsEnabled(true);
        dispatchSelectMove({ type: 'pointer-up' });
        return;
      }

      // The camera owned this gesture (pointerdown missed every object). A plain click still
      // deselects - see gestures.ts's arbitratePointerDown doc.
      if (down && isClick(down, { x: e.clientX, y: e.clientY })) {
        dispatchSelectMove({ type: 'click-miss' });
      }
    }

    // ---------- place tool ----------

    function onPlacePointerMove(e: PointerEvent): void {
      const pending = transientStore.getState().pendingPlacement;
      if (!pending) return;
      const ray = pointerToRay(e.clientX, e.clientY);
      dispatchPlace({
        type: 'pointer-move',
        origin: ray.origin,
        direction: ray.direction,
        template: { boundingSize: pending.boundingSize },
        snapContext: buildSnapContext(null, e.altKey),
      });
    }

    function onPlaceClick(e: PointerEvent): void {
      const pending = transientStore.getState().pendingPlacement;
      if (!pending) return;
      const ray = pointerToRay(e.clientX, e.clientY);
      dispatchPlace({
        type: 'click',
        origin: ray.origin,
        direction: ray.direction,
        template: { boundingSize: pending.boundingSize },
        snapContext: buildSnapContext(null, e.altKey),
        shift: e.shiftKey,
      });
    }

    // ---------- pointer + keyboard wiring ----------

    let pointerDown: { x: number; y: number; pointerId: number } | null = null;

    function setControlsEnabled(enabled: boolean): void {
      const controls = threeRef.current.controls as EnableToggle | null;
      if (controls) controls.enabled = enabled;
    }

    function onPointerMove(e: PointerEvent): void {
      const tool = useStore.getState().tool.activeTool;
      if (isP2Tool(tool)) {
        dispatchPointerMove(tool, pointerToRay(e.clientX, e.clientY));
      } else if (tool === 'place') {
        onPlacePointerMove(e);
      } else if (tool === 'select') {
        onSelectPointerMove(e);
      }
    }

    function onPointerDown(e: PointerEvent): void {
      if (e.button !== 0) return;
      const tool = useStore.getState().tool.activeTool;
      if (isP2Tool(tool) || tool === 'place') {
        pointerDown = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
        canvas.setPointerCapture(e.pointerId);
        setControlsEnabled(false);
      } else if (tool === 'select') {
        onSelectPointerDown(e);
      }
    }

    function onPointerUp(e: PointerEvent): void {
      const tool = useStore.getState().tool.activeTool;

      if (isP2Tool(tool) || tool === 'place') {
        const down = pointerDown;
        pointerDown = null;
        if (down && down.pointerId === e.pointerId && canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
        setControlsEnabled(true);
        if (!down || !isClick(down, { x: e.clientX, y: e.clientY })) return;
        if (isP2Tool(tool)) dispatchClick(tool, pointerToRay(e.clientX, e.clientY));
        else onPlaceClick(e);
        return;
      }

      if (tool === 'select') {
        onSelectPointerUp(e);
      }
    }

    function onKeyDown(e: KeyboardEvent): void {
      const target = e.target;
      const inInput =
        target instanceof HTMLElement && ['INPUT', 'TEXTAREA'].includes(target.tagName);
      if (inInput) return;

      if (e.key === 'Escape') {
        const cascade = nextEscTarget({
          hasActiveGesture: hasActiveGesture(),
          hasSelection: useStore.getState().selection.selectedId !== null,
          isDrawerOpen: useStore.getState().ui.catalogOpen,
        });
        if (cascade === 'gesture') {
          cancelActiveTool();
        } else if (cascade === 'selection') {
          useStore.getState().setSelected(null);
        } else if (cascade === 'drawer') {
          useStore.getState().setCatalogOpen(false);
        }
        // null: nothing this controller owns.
        return;
      }

      if (e.key !== '[' && e.key !== ']') return;
      if (useStore.getState().tool.activeTool !== 'select') return;
      const selectedId = useStore.getState().selection.selectedId;
      if (!selectedId) return;
      const existing = useStore.getState().doc.objects[selectedId];
      if (!existing) return;

      dispatchSelectMove({
        type: 'rotate-nudge',
        direction: e.key === ']' ? 1 : -1,
        shift: e.shiftKey,
        objectId: selectedId,
        position: tupleToVec(existing.transform.position),
        currentYaw: quaternionToYaw(tupleToQuat(existing.transform.rotation)),
      });
    }

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);

    // Switching tools mid-gesture cancels whatever was in progress (no history entry - nothing
    // was ever committed) and clears leftover ghost/point/drag visuals from the previous tool.
    const unsubscribeTool = useStore.subscribe(
      (s) => s.tool.activeTool,
      () => {
        if (selectMoveState.phase === 'grab') {
          applySelectMoveEffects(selectMoveReduce(selectMoveState, { type: 'cancel' }).effects);
        }
        measureState = initialMeasureState;
        calibrateState = initialCalibrateState;
        levelState = initialLevelState;
        placeState = initialPlaceState;
        selectMoveState = initialSelectMoveState;
        selectPointerDown = null;
        selectGestureOwnsPointer = false;
        setControlsEnabled(true);
        resetToolTransients();
        threeRef.current.invalidate();
      },
    );

    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      unsubscribeTool();
    };
  }, []);

  return null;
}
