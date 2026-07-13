// The footprint rectangle half of the plan's "Selection & feedback" technique ("cloned material +
// emissive accent tint, + footprint rectangle at floor" - dimension lines/clearance hints are
// explicitly deferred to P6, not built here). A thin, low-opacity fill plus a brighter accent
// border, sized to the object's `boundingSize`. Mounted as a child of the object's own per-object
// group (same trick as `RotateRing.tsx`), so it tracks the object's live position/yaw for free
// during a drag - `InteractionController.tsx` mutates that parent group directly, and this rides
// along with zero extra wiring.
//
// Geometry/material are all JSX-declarative (`<planeGeometry>`/`<meshBasicMaterial>`) or owned by
// drei's `<Line>` (which disposes its own geometry/material on unmount/change - see
// `MeasurementLayer.tsx`'s header comment for why that's a distinct, already-established disposal
// path from `core/dispose.ts`'s chokepoint), so nothing here needs manual disposal.
//
// ALWAYS MOUNTED, toggled via the `visible` prop rather than conditional JSX presence -
// `PlacedObjects.tsx` renders this (and `RotateRing`) for every placed object regardless of
// selection. Deliberate: mounting/unmounting this alongside a SIBLING `PlacedObjectEntry` gaining
// or losing its own selection-only children in the same React commit was found to spuriously tear
// down an unrelated, still-live sibling's `AssetObjectView`/`ParametricObjectView` (confirmed via a
// minimal repro with StrictMode disabled, ruling out a dev-only artifact - a real r3f/React 19
// reconciler interaction, not something `library/assets.ts`'s refcounting or `core/dispose.ts`'s
// chokepoint did wrong).
//
// IMPORTANT: `THREE.Raycaster` does NOT skip invisible objects on its own - a real bug was caught
// here where a deselected object's invisible footprint/rotate-ring were still hit-testable,
// silently intercepting clicks/rotates meant for something else. `scene/InteractionController.tsx`'s
// `raycastObjects` is the one place that guards against this (walks each hit's ancestor chain
// checking `.visible`) - this component and `RotateRing` rely on that guard, not on any raycaster
// behavior of their own.

import { Line } from '@react-three/drei';
import { useMemo } from 'react';
import type { Vec3 } from '@/core/types';
import type { Dims } from '@/interaction/mathUtils';
import { ACCENT_COLOR } from './toolVisuals';

/** Local-space Y of the footprint - just above the floor, and below the rotate ring's own
 * `ROTATE_RING_Y` (0.02), so the two never z-fight. */
const FOOTPRINT_Y = 0.004;
const FILL_OPACITY = 0.08;
const BORDER_OPACITY = 0.7;

export function SelectionFootprint({ dims, visible }: { dims: Dims; visible: boolean }) {
  const halfW = dims.width / 2;
  const halfD = dims.depth / 2;

  // Closed loop (5 points, first repeated last) so drei's `<Line>` draws all 4 edges.
  const corners = useMemo<Vec3[]>(
    () => [
      [-halfW, FOOTPRINT_Y, -halfD],
      [halfW, FOOTPRINT_Y, -halfD],
      [halfW, FOOTPRINT_Y, halfD],
      [-halfW, FOOTPRINT_Y, halfD],
      [-halfW, FOOTPRINT_Y, -halfD],
    ],
    [halfW, halfD],
  );

  return (
    <group visible={visible}>
      <mesh position={[0, FOOTPRINT_Y, 0]} rotation={[-Math.PI / 2, 0, 0]} frustumCulled={false}>
        <planeGeometry args={[dims.width, dims.depth]} />
        <meshBasicMaterial
          color={ACCENT_COLOR}
          transparent
          opacity={FILL_OPACITY}
          depthWrite={false}
        />
      </mesh>
      <Line
        points={corners}
        color={ACCENT_COLOR}
        lineWidth={1.5}
        transparent
        opacity={BORDER_OPACITY}
        depthTest={false}
      />
    </group>
  );
}
