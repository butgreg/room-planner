// Renders every committed measurement (`doc.measurements`) as a world-space line + a dual-unit
// label chip. This is a low-frequency, fully React-reactive component - it only re-renders when
// a measurement is added/removed/renamed or the selection changes, never per pointermove (that's
// MeasureCursor's job, reading `state/transient.ts` imperatively instead). See CLAUDE.md's 60fps
// discipline invariant.
//
// Geometry/material lifecycle: every line here is drei's `<Line>` (wraps three-stdlib's Line2 +
// LineGeometry/LineMaterial), which allocates its own geometry/material and disposes both in a
// `useEffect` cleanup keyed on the geometry reference (see node_modules/@react-three/drei/core/
// Line.js) - so removing a measurement (which unmounts its <MeasurementEntry>, keyed by id) frees
// its line geometries automatically. This is a different disposal path from `core/dispose.ts`'s
// chokepoint, which is scoped to scan/parametric-owned geometry (CLAUDE.md invariant #6); nothing
// here is scan or parametric geometry, so drei's own per-instance cleanup is the correct owner.

import { Html, Line } from '@react-three/drei';
import { useMemo } from 'react';
import type { Measurement, Vec3 } from '@/core/types';
import { formatDual } from '@/core/units';
import { useStore } from '@/state/store';
import { ACCENT_COLOR, AXIS_COLORS } from './toolVisuals';

function midpoint(a: Vec3, b: Vec3): Vec3 {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

/** Depth-tested full-opacity pass (reads correctly against nearer scan geometry) plus an x-ray
 * 25%-opacity, non-depth-tested pass, so the measurement line still reads through the scan mesh
 * when occluded - per the plan's "Measurement" section. */
function DualPassLine({ a, b }: { a: Vec3; b: Vec3 }) {
  const points = useMemo<[Vec3, Vec3]>(() => [a, b], [a, b]);
  return (
    <>
      <Line points={points} color={ACCENT_COLOR} lineWidth={2} depthTest transparent={false} />
      <Line
        points={points}
        color={ACCENT_COLOR}
        lineWidth={2}
        depthTest={false}
        transparent
        opacity={0.25}
      />
    </>
  );
}

/** Δx/Δy/Δz decomposition of `b - a`, drawn as an axis-aligned path from `a` to `b` (a -> +x ->
 * +xy -> b) so each leg's length is exactly one delta component - simple v1 take on the plan's
 * "axis triad" for the selected measurement.
 *
 * ALWAYS MOUNTED per measurement, toggled via the `visible` prop rather than conditional JSX
 * presence (`{selected && <DeltaTriad/>}`) - see `scene/SelectionFootprint.tsx`'s header comment
 * for the full rationale: a list of sibling entries (here, `MeasurementEntry`s) where selection
 * moving from one entry to another unmounts/mounts children in the same React commit is exactly
 * the topology that caused a confirmed r3f/React-19 reconciler bug elsewhere in this codebase.
 * Found in review as the one remaining instance of the old conditional-mount pattern; fixed
 * proactively before it could cause a real, visible regression. */
function DeltaTriad({ a, b, visible }: { a: Vec3; b: Vec3; visible: boolean }) {
  const cornerX: Vec3 = [b[0], a[1], a[2]];
  const cornerXY: Vec3 = [b[0], b[1], a[2]];
  return (
    <group visible={visible}>
      <Line points={[a, cornerX]} color={AXIS_COLORS.x} lineWidth={1.5} depthTest={false} />
      <Line points={[cornerX, cornerXY]} color={AXIS_COLORS.y} lineWidth={1.5} depthTest={false} />
      <Line points={[cornerXY, b]} color={AXIS_COLORS.z} lineWidth={1.5} depthTest={false} />
    </group>
  );
}

function MeasurementLabel({
  position,
  meters,
  selected,
}: {
  position: Vec3;
  meters: number;
  selected: boolean;
}) {
  const { metric, imperial } = formatDual(meters);
  return (
    <Html
      position={position}
      center
      zIndexRange={selected ? [100, 0] : [50, 0]}
      style={{ pointerEvents: 'none' }}
    >
      <div
        className={`whitespace-nowrap rounded-control border px-1.5 py-0.5 text-[11px] tabular-nums backdrop-blur-sm ${
          selected
            ? 'border-accent bg-accent/20 text-text'
            : 'border-border bg-panel text-text-secondary'
        }`}
        style={{ pointerEvents: 'none' }}
      >
        {metric} <span className="opacity-60">/</span> {imperial}
      </div>
    </Html>
  );
}

function MeasurementEntry({
  measurement,
  selected,
}: {
  measurement: Measurement;
  selected: boolean;
}) {
  const { a, b } = measurement;
  const mid = useMemo(() => midpoint(a, b), [a, b]);
  const meters = useMemo(() => distance(a, b), [a, b]);

  return (
    <group>
      <DualPassLine a={a} b={b} />
      <DeltaTriad a={a} b={b} visible={selected} />
      <MeasurementLabel position={mid} meters={meters} selected={selected} />
    </group>
  );
}

export function MeasurementLayer() {
  const measurements = useStore((s) => s.doc.measurements);
  const selectedId = useStore((s) => s.selection.selectedId);

  return (
    <>
      {Object.values(measurements).map((measurement) => (
        <MeasurementEntry
          key={measurement.id}
          measurement={measurement}
          selected={measurement.id === selectedId}
        />
      ))}
    </>
  );
}
