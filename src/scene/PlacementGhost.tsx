// Live preview of the armed placement template (`transient.pendingPlacement`) while the place tool
// is active, at the pose `transient.placementGhost` last resolved (`interaction/machines/place.ts`
// via `scene/InteractionController.tsx`) - 50% opacity accent tint, red tint when `!valid`, per the
// plan's "Placement & manipulation" section.
//
// Split into two concerns, matching `MeasureCursor.tsx`'s established imperative-read idiom for
// the high-frequency half:
//   - WHICH template is armed (`pendingPlacement`) changes rarely (only on a fresh catalog pick),
//     so it's read reactively via zustand's generic `useStore(transientStore, selector)` - a real
//     React subscription is fine here, it only re-renders (and regenerates geometry) on an actual
//     catalog selection, never per pointermove.
//   - WHERE the ghost sits (`placementGhost`'s position/rotation/valid) changes every pointermove,
//     so it's read imperatively inside `useFrame`, mutating the same wrapper Object3D + swapping
//     between two shared, cached ghost materials (never per-frame allocation) - see CLAUDE.md's
//     60fps discipline invariant.
//
// Disposal: calling `getParametricDef(typeId)?.generate(params)` to preview a def allocates real
// geometry, exactly like `ParametricObjectView.tsx` - the same effect-cleanup-disposes-the-group
// pattern applies here (every catalog re-pick, and unmounting when the place tool exits, disposes
// the previous ghost's geometries through `core/dispose.ts`'s chokepoint). The two ghost tint
// materials are module-level shared singletons (mirroring `parametric/materials.ts`'s policy) and
// are never disposed - every generated ghost mesh gets ITS material swapped to one of these two
// instead of touching the mesh's real (shared, cached) production material at all.

import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type { Group } from 'three';
import { Mesh, MeshBasicMaterial, Group as ThreeGroup } from 'three';
import { useStore as useVanillaStore } from 'zustand';
import { disposeGeometries } from '@/core/dispose';
import { box } from '@/parametric/geo';
import { getParametricDef } from '@/parametric/registry';
import type { PendingPlacementTemplate } from '@/state/transient';
import { transientStore } from '@/state/transient';
import { SnapFlash } from './SnapFlash';
import { ACCENT_COLOR, DANGER_COLOR } from './toolVisuals';

const GHOST_OPACITY = 0.5;

const ghostValidMaterial = new MeshBasicMaterial({
  color: ACCENT_COLOR,
  transparent: true,
  opacity: GHOST_OPACITY,
  depthWrite: false,
});
const ghostInvalidMaterial = new MeshBasicMaterial({
  color: DANGER_COLOR,
  transparent: true,
  opacity: GHOST_OPACITY,
  depthWrite: false,
});

/** Builds the previewed template's geometry - a real parametric `generate()` call for `kind:
 * 'parametric'`, or a placeholder box (same convention `AssetPlaceholder.tsx` uses) for `kind:
 * 'asset'` (unreachable until the P5 asset library exists, but handled per `PendingPlacementTemplate`'s
 * full union so this never silently drops a template kind). `null` renders nothing (no armed
 * template, or a typeId that's gone missing from the registry). */
function buildGhostGroup(pending: PendingPlacementTemplate | null): Group | null {
  if (!pending) return null;
  if (pending.kind === 'parametric') {
    const def = getParametricDef(pending.typeId);
    return def ? def.generate(pending.params) : null;
  }
  const { width, depth, height } = pending.boundingSize;
  const group = new ThreeGroup();
  group.add(new Mesh(box(width, depth, height, [0, height / 2, 0]), ghostValidMaterial));
  return group;
}

function applyGhostMaterial(group: Group, valid: boolean): void {
  const material = valid ? ghostValidMaterial : ghostInvalidMaterial;
  group.traverse((obj) => {
    if (obj instanceof Mesh) obj.material = material;
  });
}

export function PlacementGhost() {
  const invalidate = useThree((s) => s.invalidate);
  const pending = useVanillaStore(transientStore, (s) => s.pendingPlacement);
  const wrapperRef = useRef<Group>(null);

  const ghostGroup = useMemo(() => buildGhostGroup(pending), [pending]);

  // Disposes exactly the group this effect's setup built, whenever the armed template changes
  // (a new catalog pick) or the place tool exits (unmount) - same pattern as
  // `ParametricObjectView.tsx`'s regenerate-disposal effect.
  useEffect(() => {
    if (ghostGroup) applyGhostMaterial(ghostGroup, true);
    invalidate();
    return () => {
      if (ghostGroup) disposeGeometries(ghostGroup);
    };
  }, [ghostGroup, invalidate]);

  useFrame(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const ghost = transientStore.getState().placementGhost;
    const show = ghost !== null && ghostGroup !== null;
    wrapper.visible = show;
    if (show && ghost && ghostGroup) {
      wrapper.position.set(ghost.position[0], ghost.position[1], ghost.position[2]);
      wrapper.quaternion.set(
        ghost.rotation[0],
        ghost.rotation[1],
        ghost.rotation[2],
        ghost.rotation[3],
      );
      applyGhostMaterial(ghostGroup, ghost.valid);
    }
  });

  if (!ghostGroup) return null;

  return (
    <group ref={wrapperRef} visible={false} frustumCulled={false}>
      <primitive object={ghostGroup} />
      {/* Plan's "Snapping" section: "Visible accent flash on every snap." - edge-triggered off
          `placementGhost.snappedTo` transitioning from null to non-null; see SnapFlash.tsx. */}
      <SnapFlash getSnappedTo={() => transientStore.getState().placementGhost?.snappedTo ?? null} />
    </group>
  );
}
