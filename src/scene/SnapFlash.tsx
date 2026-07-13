// A brief, edge-triggered "just snapped" accent flash - the plan's "Snapping" section: "Visible
// accent flash on every snap." Mounted at the local origin of whichever wrapper `Object3D` is
// already being positioned every frame by its owner - `PlacementGhost.tsx`'s ghost wrapper (armed-
// template preview, live-updated from `transient.placementGhost`) or a placed object's own per-
// object group during a `selectMove.ts` move-drag (`PlacedObjects.tsx`, live-updated from
// `transient.dragPose`) - so no positioning math is needed here, only the flash's own decay.
//
// Polls `getSnappedTo()` once per frame via `useFrame` (never a React subscription - a snap must
// not cost a React commit, per CLAUDE.md's 60fps discipline) and is edge-triggered: the flash only
// (re)starts the instant `snappedTo` transitions from `null` to non-null ("just snapped", not
// "currently snapped" - so it reads as a pulse, not a permanently-on tint). Once triggered, the
// flash plays to completion by mutating a ring mesh's scale/material opacity directly every frame,
// independent of `snappedTo` changing again mid-flash (e.g. the drag ending and `dragPose` resetting
// to `null` at pointerup). Every animated frame calls `invalidate()` to keep scheduling the next
// tick - `frameloop="demand"` has no steady clock, so nothing repaints on its own once the
// triggering pointermove's own `invalidate()` call has been consumed.
//
// ALWAYS MOUNTED wherever it's placed (matches `SelectionFootprint`/`RotateRing`'s established
// pattern - see that file's header comment), starts invisible, and disables raycasting
// (`raycast={() => {}}`) since it's purely decorative and may be nested inside the
// `'placed-objects'` group `scene/InteractionController.tsx`'s `raycastObjects` recurses into (see
// `DimensionLines.tsx`'s header comment for the exact bug class this guards against).

import { useFrame, useThree } from '@react-three/fiber';
import { useRef } from 'react';
import type { Mesh, MeshBasicMaterial } from 'three';
import type { TransientSnapKind } from '@/state/transient';
import { ACCENT_COLOR } from './toolVisuals';

const FLASH_DURATION = 0.35; // seconds
const FLASH_START_SCALE = 0.6;
const FLASH_END_SCALE = 1.8;
/** Local-space Y - between `SelectionFootprint`'s floor plane (0.004) and `RotateRing`'s torus
 * (0.02), so nothing z-fights. */
const FLASH_Y = 0.012;

/** Disables raycasting on the mesh this is assigned to - see this module's header comment. */
function noRaycast(): void {}

export function SnapFlash({ getSnappedTo }: { getSnappedTo: () => TransientSnapKind | null }) {
  const meshRef = useRef<Mesh>(null);
  const materialRef = useRef<MeshBasicMaterial>(null);
  const prevSnapped = useRef<TransientSnapKind | null>(null);
  const elapsed = useRef(Number.POSITIVE_INFINITY);
  const invalidate = useThree((s) => s.invalidate);

  useFrame((_, delta) => {
    const snapped = getSnappedTo();
    if (snapped !== null && prevSnapped.current === null) {
      elapsed.current = 0; // edge trigger: just snapped
    } else if (elapsed.current <= FLASH_DURATION) {
      elapsed.current += delta;
    }
    prevSnapped.current = snapped;

    const mesh = meshRef.current;
    const material = materialRef.current;
    if (!mesh || !material) return;

    if (elapsed.current > FLASH_DURATION) {
      if (mesh.visible) mesh.visible = false;
      return;
    }
    const t = elapsed.current / FLASH_DURATION;
    mesh.visible = true;
    mesh.scale.setScalar(FLASH_START_SCALE + t * (FLASH_END_SCALE - FLASH_START_SCALE));
    material.opacity = 1 - t;
    invalidate();
  });

  return (
    <mesh
      ref={meshRef}
      position={[0, FLASH_Y, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      visible={false}
      frustumCulled={false}
      raycast={noRaycast}
    >
      <ringGeometry args={[0.06, 0.09, 24]} />
      <meshBasicMaterial
        ref={materialRef}
        color={ACCENT_COLOR}
        transparent
        opacity={0}
        depthTest={false}
        depthWrite={false}
      />
    </mesh>
  );
}
