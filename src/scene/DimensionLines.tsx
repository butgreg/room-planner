// Live W/D/H dimension lines + Html chip labels for the selected object - the plan's "Selection &
// feedback" section: "Live W/D/H dimension lines with Html labels on selection." Sized from
// `dims` (`scene/objectDims.ts`'s `boundingSizeForObject`, already used by `PlacedObjects.tsx`/
// `SelectionFootprint.tsx`/`RotateRing.tsx`), colored per axis matching `toolVisuals.ts`'s
// `AXIS_COLORS` (width -> X -> red, height -> Y -> green, depth -> Z -> blue) - the same
// convention `MeasurementLayer.tsx`'s `DeltaTriad` already established for axis-decomposed
// lengths.
//
// Mounted as a child of the object's own per-object group (same trick as `SelectionFootprint`/
// `RotateRing`), so it tracks the object's live position/yaw for free during a drag - no extra
// wiring needed, and (unlike `ClearanceHints.tsx`, which intentionally freezes between recomputes
// because its rays are expensive BVH-vs-scan casts) that's exactly the desired "live" behavior
// here: W/D/H never change from a move/rotate drag, only the object's pose does, so nothing here
// needs to recompute mid-drag either - the numbers are `useMemo`'d off `dims` alone.
//
// ALWAYS MOUNTED, toggled via the `visible` prop rather than conditional JSX presence - see
// `SelectionFootprint.tsx`'s header comment for the full rationale (a confirmed r3f/React 19
// reconciler bug from conditionally mounting selection-only children alongside an unrelated
// sibling's own new children in the same commit). drei's `<Html>` does NOT hide itself when an
// ancestor `Object3D.visible` is false (it only checks "behind camera" / its own `occlude` raycast
// target, never the three.js `.visible` flag - see node_modules/@react-three/drei/web/Html.js), so
// the `<Line>`s below are hidden via a wrapping `<group visible={visible}>` (skips them from the
// WebGL render pass entirely) while each label's `<Html>` stays permanently mounted and instead
// toggles its own DOM node's `display` directly - the JSX tree itself never changes shape either
// way.
//
// Every `<Line>` here explicitly disables raycasting (`raycast={() => {}}`) - purely informational,
// must never intercept `scene/InteractionController.tsx`'s `raycastObjects`, which recurses into
// EVERY descendant of the `'placed-objects'` group this is parented under
// (`raycaster.intersectObjects(root.children, true)`) regardless of tags. An untagged hit here
// would abort `raycastObjects` with no `shelvesObjectId` found while walking up (see that module's
// hit-walk loop), silently swallowing a click meant for the object underneath - the same
// invisible-but-still-hittable bug class already caught once for `RotateRing`/`SelectionFootprint`,
// just the "wrong owner" flavor instead of the "deselected but still clickable" one.
// `ClearanceHints.tsx` takes the complementary fix of living in a wholly separate named group
// outside `'placed-objects'`, structurally exempt from that query - not viable here since these
// lines *want* the free live-position tracking that nesting inside the object's own group provides.
//
// A THIRD, DOM-level flavor of the same bug class was also found and fixed project-wide: drei's
// `<Html>` renders its own OUTER positioning wrapper `<div>` (a real DOM element sized/positioned
// to match the label), separate from whatever content you nest inside it - setting
// `pointer-events: none` only on that inner content (as every `<Html>` usage in this codebase did
// before P6) leaves the outer wrapper itself hit-testable, silently intercepting real clicks meant
// for the canvas beneath it whenever a label happens to sit at the click point. Caught here because
// P6 added far more always-live per-object `<Html>` chips (this file's 3 + `ClearanceHints.tsx`'s
// 5) than existed before, making the collision far more likely in practice - but the bug was latent
// in every pre-existing `<Html>` usage too (`AssetPlaceholder.tsx`, `AssetObjectView.tsx`,
// `MeasurementLayer.tsx`), all fixed the same way: pass `style={{ pointerEvents: 'none' }}` as the
// `style` PROP on `<Html>` itself, not just on the inner content `<div>`. Note this is NOT the same
// as drei's own `pointerEvents` convenience prop - that prop is only honored in `Html`'s `transform`
// render mode (see `node_modules/@react-three/drei/web/Html.js`: `transformInnerStyles`, the only
// place the `pointerEvents` prop is read, is exclusively used in the `transform === true` branch).
// None of this codebase's `<Html>` usages pass `transform`, so they all take the default branch,
// where the outer wrapper's style comes from `styles = { position, transform: center ? ... , ...
// style }` - i.e. only the `style` PROP reaches the outer wrapper in that branch. Passing
// `pointerEvents="none"` (as an initial, INCORRECT fix attempt here did) compiles and looks
// plausible but is silently a no-op outside transform mode - confirmed by direct inspection of the
// rendered DOM during a real e2e run before landing on the `style` prop instead.

import { Html, Line } from '@react-three/drei';
import { useMemo } from 'react';
import type { Vec3 } from '@/core/types';
import { formatLength } from '@/core/units';
import type { Dims } from '@/interaction/mathUtils';
import { useStore } from '@/state/store';
import { AXIS_COLORS } from './toolVisuals';

/** How far outside the footprint/height each dimension line sits. */
const MARGIN = 0.08;
/** Local-space Y for the width/depth lines - above `SelectionFootprint`'s floor plane (0.004) and
 * below `RotateRing`'s torus (0.02), so nothing z-fights. */
const LINE_Y = 0.01;
const TICK_OPACITY = 0.5;

/** Disables raycasting on the line this is assigned to - see this module's header comment. */
function noRaycast(): void {}

interface DimGeometry {
  main: [Vec3, Vec3];
  tickA: [Vec3, Vec3];
  tickB: [Vec3, Vec3];
  label: Vec3;
}

function DimLabel({
  position,
  meters,
  visible,
}: {
  position: Vec3;
  meters: number;
  visible: boolean;
}) {
  const unit = useStore((s) => s.prefs.unit);
  return (
    <Html position={position} center zIndexRange={[60, 0]} style={{ pointerEvents: 'none' }}>
      <div
        className="whitespace-nowrap rounded-control border border-border bg-panel px-1.5 py-0.5 text-[11px] tabular-nums text-text backdrop-blur-sm"
        style={{ pointerEvents: 'none', display: visible ? 'block' : 'none' }}
      >
        {formatLength(meters, unit)}
      </div>
    </Html>
  );
}

export function DimensionLines({ dims, visible }: { dims: Dims; visible: boolean }) {
  const halfW = dims.width / 2;
  const halfD = dims.depth / 2;
  const height = dims.height;

  const geometry = useMemo(() => {
    const widthZ = halfD + MARGIN;
    const depthX = halfW + MARGIN;
    const cornerX = halfW + MARGIN;
    const cornerZ = halfD + MARGIN;

    const width: DimGeometry = {
      main: [
        [-halfW, LINE_Y, widthZ],
        [halfW, LINE_Y, widthZ],
      ],
      tickA: [
        [-halfW, LINE_Y, halfD],
        [-halfW, LINE_Y, widthZ],
      ],
      tickB: [
        [halfW, LINE_Y, halfD],
        [halfW, LINE_Y, widthZ],
      ],
      label: [0, LINE_Y, widthZ],
    };
    const depth: DimGeometry = {
      main: [
        [depthX, LINE_Y, -halfD],
        [depthX, LINE_Y, halfD],
      ],
      tickA: [
        [halfW, LINE_Y, -halfD],
        [depthX, LINE_Y, -halfD],
      ],
      tickB: [
        [halfW, LINE_Y, halfD],
        [depthX, LINE_Y, halfD],
      ],
      label: [depthX, LINE_Y, 0],
    };
    const heightGeo: DimGeometry = {
      main: [
        [cornerX, 0, cornerZ],
        [cornerX, height, cornerZ],
      ],
      tickA: [
        [halfW, 0, halfD],
        [cornerX, 0, cornerZ],
      ],
      tickB: [
        [halfW, height, halfD],
        [cornerX, height, cornerZ],
      ],
      label: [cornerX, height / 2, cornerZ],
    };
    return { width, depth, height: heightGeo };
  }, [halfW, halfD, height]);

  return (
    <>
      <group visible={visible}>
        <Line
          points={geometry.width.main}
          color={AXIS_COLORS.x}
          lineWidth={1.5}
          depthTest={false}
          raycast={noRaycast}
        />
        <Line
          points={geometry.width.tickA}
          color={AXIS_COLORS.x}
          lineWidth={1}
          depthTest={false}
          transparent
          opacity={TICK_OPACITY}
          raycast={noRaycast}
        />
        <Line
          points={geometry.width.tickB}
          color={AXIS_COLORS.x}
          lineWidth={1}
          depthTest={false}
          transparent
          opacity={TICK_OPACITY}
          raycast={noRaycast}
        />

        <Line
          points={geometry.depth.main}
          color={AXIS_COLORS.z}
          lineWidth={1.5}
          depthTest={false}
          raycast={noRaycast}
        />
        <Line
          points={geometry.depth.tickA}
          color={AXIS_COLORS.z}
          lineWidth={1}
          depthTest={false}
          transparent
          opacity={TICK_OPACITY}
          raycast={noRaycast}
        />
        <Line
          points={geometry.depth.tickB}
          color={AXIS_COLORS.z}
          lineWidth={1}
          depthTest={false}
          transparent
          opacity={TICK_OPACITY}
          raycast={noRaycast}
        />

        <Line
          points={geometry.height.main}
          color={AXIS_COLORS.y}
          lineWidth={1.5}
          depthTest={false}
          raycast={noRaycast}
        />
        <Line
          points={geometry.height.tickA}
          color={AXIS_COLORS.y}
          lineWidth={1}
          depthTest={false}
          transparent
          opacity={TICK_OPACITY}
          raycast={noRaycast}
        />
        <Line
          points={geometry.height.tickB}
          color={AXIS_COLORS.y}
          lineWidth={1}
          depthTest={false}
          transparent
          opacity={TICK_OPACITY}
          raycast={noRaycast}
        />
      </group>

      <DimLabel position={geometry.width.label} meters={dims.width} visible={visible} />
      <DimLabel position={geometry.depth.label} meters={dims.depth} visible={visible} />
      <DimLabel position={geometry.height.label} meters={dims.height} visible={visible} />
    </>
  );
}
