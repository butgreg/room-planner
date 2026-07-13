// The Y-axis rotation handle: a thin torus lying flat in the object's LOCAL XZ plane, at the exact
// radius/height `interaction/mathUtils.ts`'s "rotate-ring geometry contract" specifies, so
// `scene/InteractionController.tsx`'s `raycastObjects` hit-tests the same geometry that's actually
// drawn. Mounted as a child of the object's own per-object group (`PlacedObjects.tsx`), so it
// inherits the object's world position/yaw for free - no world-space math needed here.
//
// ALWAYS MOUNTED, toggled via the `visible` prop rather than conditional JSX presence - see
// `SelectionFootprint.tsx`'s header comment for the full rationale (a real r3f/React 19
// reconciler interaction where conditionally mounting this alongside a sibling's own new children
// in the same commit spuriously unmounted an unrelated, still-live sibling) AND for why hit-testing
// correctly stays inert while deselected only because `InteractionController.tsx`'s `raycastObjects`
// explicitly checks `.visible` up the ancestor chain - `THREE.Raycaster` itself does not.
//
// Kept visually subtle by default (thin tube, low opacity) so it doesn't compete with the object
// itself; brightens on hover so it's still discoverable. Uses r3f's own pointer-event system
// (`onPointerOver`/`onPointerOut`) purely for this local hover affordance - entirely separate from
// `InteractionController.tsx`'s raw-DOM gesture wiring (which drives the actual drag), so this
// never interferes with drag arbitration.
//
// Geometry/material here are JSX-declarative (`<torusGeometry>`/`<meshBasicMaterial>`), which r3f
// auto-disposes on unmount or when `args` change - no manual `core/dispose.ts` bookkeeping needed
// (that chokepoint is only for `<primitive>`-mounted, manually-constructed objects like the
// generated parametric Group).

import type { ThreeEvent } from '@react-three/fiber';
import { useState } from 'react';
import type { Dims } from '@/interaction/mathUtils';
import { ROTATE_RING_Y, rotateRingRadius } from '@/interaction/mathUtils';
import { ACCENT_COLOR } from './toolVisuals';

const TUBE_RADIUS = 0.006;
const RADIAL_SEGMENTS = 8;
const TUBULAR_SEGMENTS = 48;
const IDLE_OPACITY = 0.35;
const HOVER_OPACITY = 0.9;

export function RotateRing({ dims, visible }: { dims: Dims; visible: boolean }) {
  const [hovered, setHovered] = useState(false);
  const radius = rotateRingRadius(dims);

  return (
    <mesh
      visible={visible}
      position={[0, ROTATE_RING_Y, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      userData={{ shelvesPart: 'rotate-ring' }}
      frustumCulled={false}
      onPointerOver={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        setHovered(false);
      }}
    >
      <torusGeometry args={[radius, TUBE_RADIUS, RADIAL_SEGMENTS, TUBULAR_SEGMENTS]} />
      <meshBasicMaterial
        color={ACCENT_COLOR}
        transparent
        opacity={hovered ? HOVER_OPACITY : IDLE_OPACITY}
        depthTest={false}
      />
    </mesh>
  );
}
