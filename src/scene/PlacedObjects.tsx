// Mounts every `doc.objectOrder` entry inside the `'placed-objects'` named group that
// `scene/InteractionController.tsx` expects - see that file's "placed-object scene contract" doc
// comment: one child group per object, tagged `userData.shelvesObjectId`, holding the object's
// rendered geometry (`ParametricObjectView` / `AssetObjectView`, which itself degrades to
// `AssetPlaceholder` while loading or on failure) plus a rotate-ring handle, a footprint
// rectangle, live W/D/H dimension lines, and a snap-flash pulse (all parented under the same group
// so they track its live transform for free during a drag). These are always mounted and toggle
// their own `visible` prop rather than being conditionally rendered here - see
// `SelectionFootprint.tsx`'s header comment for why (conditionally mounting them alongside an
// unrelated sibling's own new children in the same React commit was found to spuriously unmount
// that sibling's geometry view - a real r3f/React 19 reconciler interaction, confirmed with
// StrictMode disabled to rule out a dev-only artifact).
//
// Clearance hints are the one selection-feedback piece that does NOT live inside this per-object
// group - see `ClearanceHints.tsx`'s header comment for why (its BVH-vs-scan rays are intentionally
// NOT live-tracked during a drag, so they're rendered in world space from a separate
// `<group name="clearance-hints">` sibling instead, which also happens to keep them structurally
// exempt from `InteractionController.tsx`'s `raycastObjects` query).
//
// Store -> scene sync is a `useEffect` keyed on `object.transform`'s reference, per the plan's
// "Store -> scene sync is a `useEffect` on the transform reference (fires only on dispatch/undo)"
// - it does NOT run on every render, and it must never fight an in-progress drag: during a drag,
// `InteractionController.tsx` mutates this same group's `.position`/`.quaternion` directly and
// only commits a new `object.transform` (hence a new reference, hence a new sync) at pointerup,
// so there's no window where both this effect and a live drag are driving the group at once.

import { useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import type { Group } from 'three';
import type { PlacedObject } from '@/core/types';
import { useStore } from '@/state/store';
import { transientStore } from '@/state/transient';
import { AssetObjectView } from './AssetObjectView';
import { ClearanceHints } from './ClearanceHints';
import { DimensionLines } from './DimensionLines';
import { boundingSizeForObject } from './objectDims';
import { ParametricObjectView } from './ParametricObjectView';
import { RotateRing } from './RotateRing';
import { SelectionFootprint } from './SelectionFootprint';
import { SnapFlash } from './SnapFlash';

function PlacedObjectEntry({ object, selected }: { object: PlacedObject; selected: boolean }) {
  const groupRef = useRef<Group>(null);
  const invalidate = useThree((s) => s.invalidate);

  // biome-ignore lint/correctness/useExhaustiveDependencies: invalidate is stable from useThree
  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    const { position, rotation } = object.transform;
    group.position.set(position[0], position[1], position[2]);
    group.quaternion.set(rotation[0], rotation[1], rotation[2], rotation[3]);
    invalidate();
  }, [object.transform]);

  const dims = boundingSizeForObject(object);

  return (
    <group ref={groupRef} visible={object.visible} userData={{ shelvesObjectId: object.id }}>
      {object.kind === 'parametric' ? (
        <ParametricObjectView object={object} selected={selected} />
      ) : (
        <AssetObjectView object={object} selected={selected} />
      )}
      <SelectionFootprint dims={dims} visible={selected} />
      <RotateRing dims={dims} visible={selected} />
      <DimensionLines dims={dims} visible={selected} />
      <SnapFlash
        getSnappedTo={() => {
          const dragPose = transientStore.getState().dragPose;
          return dragPose && dragPose.objectId === object.id ? dragPose.snappedTo : null;
        }}
      />
    </group>
  );
}

export function PlacedObjects() {
  const objectOrder = useStore((s) => s.doc.objectOrder);
  const objects = useStore((s) => s.doc.objects);
  const selectedId = useStore((s) => s.selection.selectedId);

  return (
    <>
      <group name="placed-objects">
        {objectOrder.map((id) => {
          const object = objects[id];
          if (!object) return null;
          return <PlacedObjectEntry key={id} object={object} selected={id === selectedId} />;
        })}
      </group>
      <group name="clearance-hints">
        {objectOrder.map((id) => {
          const object = objects[id];
          if (!object) return null;
          const dims = boundingSizeForObject(object);
          return (
            <ClearanceHints key={id} object={object} dims={dims} selected={id === selectedId} />
          );
        })}
      </group>
    </>
  );
}
