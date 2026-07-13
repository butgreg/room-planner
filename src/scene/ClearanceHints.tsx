// Clearance hints for the selected object - the plan's "Selection & feedback" section: "Clearance
// hints: 5 BVH raycasts from OBB faces; dashed line + distance chip when < 1 m." Face set chosen:
// the 4 horizontal footprint faces (+X/-X/+Z/-Z, at half-height, mirroring `snapping.ts`'s
// `findWallSnapCandidate` - "4 outward rays from footprint faces" for wall-snap) PLUS the top face
// (+Y, at full height) - the natural reading of "how much clearance does this object have on every
// side, plus above" and the plan's own wording doesn't specify a 5th face beyond "OBB faces", so
// this is the most literal/complete "every face but the floor" set (the floor face is never useful
// here - placed objects already rest on/against the scan there by construction).
//
// UNLIKE `DimensionLines.tsx`, this does NOT live inside the object's own per-object group. Each
// ray is a real BVH raycast against the (potentially huge) scan mesh, so per CLAUDE.md's 60fps
// discipline and this phase's explicit instruction, it is recomputed only on `object.transform`
// changing, `selected` changing, or the scan changing - never per frame, and NEVER during a live
// drag (which only mutates the Object3D directly and commits a new `object.transform` reference at
// pointerup - see `PlacedObjects.tsx`'s own sync effect for the identical discipline). If this were
// nested inside the live-mutated per-object group instead, its last-computed (necessarily stale,
// pre-drag) hit points would incorrectly drag along with the object in local space during a move;
// rendering it in world space at a stable sibling location instead means it simply stays frozen at
// its last-known-correct world position until the drag commits and the effect recomputes - the
// correct visual for "intentionally not live-tracked".
//
// Mounted by `PlacedObjects.tsx` inside a dedicated `<group name="clearance-hints">`, a sibling of
// (never a descendant of) `<group name="placed-objects">` - this is what keeps every `<Line>`/
// `<Html>` here structurally exempt from `scene/InteractionController.tsx`'s `raycastObjects`,
// which recurses into every descendant of the `'placed-objects'` root
// (`raycaster.intersectObjects(root.children, true)`) regardless of tags. Each `<Line>` also sets
// `raycast={() => {}}` as defense in depth, matching `DimensionLines.tsx`'s header comment on the
// same bug class (already caught once for `RotateRing`/`SelectionFootprint`).
//
// ALWAYS MOUNTED, and internally renders a FIXED 5-slot array (`rays`, always length 5, `null` for
// a face with no hit or a hit beyond the 1 m threshold) rather than a variable-length list built
// from only the "hit" rays - so the number of mounted `<Line>`/`<Html>` children never changes
// between renders/selections, matching `SelectionFootprint.tsx`'s "never conditional JSX presence"
// rule in spirit even though this isn't nested per-object-sibling state the way that bug needed.
// Each slot toggles its own `visible`/CSS `display` exactly like `DimensionLines.tsx` does.
//
// Gracefully renders all-empty (no scan loaded, no BVH, or object not selected) rather than
// throwing - mirrors `scene/InteractionController.tsx`'s own `raycastScan`, which likewise doesn't
// special-case point-cloud scans (no BVH is built for `Points` - see `scan/pipeline/bvh.ts` -  but
// `doc.scan.bvhReady` is still reported `true` for them, per `pipeline/ingest.ts`'s comment, "there
// is simply no BVH-dependent interaction to gate for this render mode"); a point-cloud scan simply
// tends to produce sparse or no hits here, which degrades to "no chip" rather than a crash.

import { Html, Line } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import { Quaternion, Raycaster, Vector3 } from 'three';
import type { PlacedObject, Vec3 } from '@/core/types';
import { formatLength } from '@/core/units';
import type { Dims } from '@/interaction/mathUtils';
import { getScanAsset } from '@/scan/assets';
import { useStore } from '@/state/store';
import { ACCENT_COLOR } from './toolVisuals';

const CLEARANCE_THRESHOLD = 1; // meters - only render hits closer than this
const DASH_SIZE = 0.04;
const GAP_SIZE = 0.03;
/** A degenerate zero-length segment for empty ray slots - never visible (see the fixed-slot
 * discipline in this module's header comment), just keeps `<Line>`'s `points` prop well-formed. */
const EMPTY_SEGMENT: [Vec3, Vec3] = [
  [0, 0, 0],
  [0, 0, 0],
];
const EMPTY_POINT: Vec3 = [0, 0, 0];

/** Disables raycasting on the line this is assigned to - see this module's header comment. */
function noRaycast(): void {}

interface ClearanceRay {
  from: Vec3;
  to: Vec3;
  mid: Vec3;
  distance: number;
}

/** The 5 OBB face rays in the object's LOCAL frame (before yaw/position) - see this module's
 * header comment for the chosen face set. */
function localFaceRays(dims: Dims): { local: Vector3; outward: Vector3 }[] {
  const halfW = dims.width / 2;
  const halfD = dims.depth / 2;
  const halfH = dims.height / 2;
  return [
    { local: new Vector3(halfW, halfH, 0), outward: new Vector3(1, 0, 0) },
    { local: new Vector3(-halfW, halfH, 0), outward: new Vector3(-1, 0, 0) },
    { local: new Vector3(0, halfH, halfD), outward: new Vector3(0, 0, 1) },
    { local: new Vector3(0, halfH, -halfD), outward: new Vector3(0, 0, -1) },
    { local: new Vector3(0, dims.height, 0), outward: new Vector3(0, 1, 0) },
  ];
}

function computeClearanceRays(
  object: PlacedObject,
  dims: Dims,
  scanRoot: Parameters<Raycaster['intersectObject']>[0],
): (ClearanceRay | null)[] {
  const quat = new Quaternion(...object.transform.rotation);
  const pos = new Vector3(...object.transform.position);
  const raycaster = new Raycaster();
  raycaster.firstHitOnly = true;
  raycaster.far = CLEARANCE_THRESHOLD;

  return localFaceRays(dims).map((face) => {
    const origin = face.local.clone().applyQuaternion(quat).add(pos);
    const direction = face.outward.clone().applyQuaternion(quat).normalize();
    raycaster.set(origin, direction);
    const hit = raycaster.intersectObject(scanRoot, true)[0];
    if (!hit || hit.distance >= CLEARANCE_THRESHOLD) return null;
    const from: Vec3 = [origin.x, origin.y, origin.z];
    const to: Vec3 = [hit.point.x, hit.point.y, hit.point.z];
    return {
      from,
      to,
      mid: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2],
      distance: hit.distance,
    };
  });
}

function ClearanceRaySlot({ ray, visible }: { ray: ClearanceRay | null; visible: boolean }) {
  const unit = useStore((s) => s.prefs.unit);
  const show = visible && ray !== null;
  return (
    <>
      <group visible={show}>
        <Line
          points={ray ? [ray.from, ray.to] : EMPTY_SEGMENT}
          color={ACCENT_COLOR}
          lineWidth={1.5}
          dashed
          dashSize={DASH_SIZE}
          gapSize={GAP_SIZE}
          depthTest={false}
          raycast={noRaycast}
        />
      </group>
      <Html
        position={ray ? ray.mid : EMPTY_POINT}
        center
        zIndexRange={[55, 0]}
        style={{ pointerEvents: 'none' }}
      >
        <div
          className="whitespace-nowrap rounded-control border border-border bg-panel px-1.5 py-0.5 text-[11px] tabular-nums text-text-secondary backdrop-blur-sm"
          style={{ pointerEvents: 'none', display: show ? 'block' : 'none' }}
        >
          {ray ? formatLength(ray.distance, unit) : ''}
        </div>
      </Html>
    </>
  );
}

export function ClearanceHints({
  object,
  dims,
  selected,
}: {
  object: PlacedObject;
  dims: Dims;
  selected: boolean;
}) {
  const scanId = useStore((s) => s.doc.scanId);
  const bvhReady = useStore((s) => s.doc.scan?.bvhReady ?? false);
  const invalidate = useThree((s) => s.invalidate);
  const [rays, setRays] = useState<(ClearanceRay | null)[]>([null, null, null, null, null]);

  // Recomputes only on the object's transform reference changing (dispatch/undo, never mid-drag -
  // see this module's header comment), the object's dims values changing, selection changing, or
  // the scan changing/finishing its BVH build. `dims` itself is a fresh object literal every parent
  // render (see `objectDims.ts`), so its scalar fields - not its reference - are the real
  // dependency; `invalidate` is stable from `useThree` per this codebase's established convention.
  // biome-ignore lint/correctness/useExhaustiveDependencies: dims/object tracked by value below, not by reference (see comment above); invalidate is stable from useThree.
  useEffect(() => {
    if (!selected || !scanId || !bvhReady) {
      setRays([null, null, null, null, null]);
      return;
    }
    const asset = getScanAsset(scanId);
    if (!asset) {
      setRays([null, null, null, null, null]);
      return;
    }
    setRays(computeClearanceRays(object, dims, asset.root));
    invalidate();
  }, [
    object.transform,
    dims.width,
    dims.depth,
    dims.height,
    selected,
    scanId,
    bvhReady,
    invalidate,
  ]);

  return (
    <>
      {rays.map((ray, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length (5) array of OBB-face slots, never reordered/inserted/removed - index IS the stable identity here.
        <ClearanceRaySlot key={i} ray={ray} visible={selected} />
      ))}
    </>
  );
}
