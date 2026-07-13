// Small shared three.js-math-only helpers used by place.ts, selectMove.ts, and snapping.ts. Kept
// in one module because all three need the same yaw-quaternion / ground-plane-intersection
// primitives and this avoids drift between copies. Pure, React/DOM-free - see CLAUDE.md's purity
// boundary invariant (three.js math types only, never app-local imports).

import { Plane, Quaternion, Ray, Vector3 } from 'three';

/** Structural mirror of `core/types.ts`'s `Dims` - re-declared here (never imported) because
 * `interaction/` may not import app-local modules, only three.js math types. Any object shaped
 * `{width, depth, height}` (in particular `core/types.ts`'s real `Dims`) satisfies this. */
export interface Dims {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}

/**
 * Every placed object's rotation is a pure Y-axis (yaw) quaternion in v1: floor items start
 * unrotated and the user rotates via the ring/`[`/`]` afterward (see selectMove.ts), wall items
 * get their yaw from the wall normal at drop time (see place.ts) - nothing in the app produces
 * pitch/roll. Machines work with the scalar yaw (radians) internally and convert to/from a
 * quaternion only at the effect boundary (`scene/InteractionController.tsx`).
 */
export function yawToQuaternion(yaw: number): Quaternion {
  return new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);
}

/** Inverse of `yawToQuaternion` - only valid for pure-Y-axis quaternions (see module comment
 * above), which is every quaternion this app ever produces for a placed object's `transform`. */
export function quaternionToYaw(q: Quaternion): number {
  return 2 * Math.atan2(q.y, q.w);
}

/**
 * The yaw that rotates local +Z (the generator convention's "front face" - see `core/types.ts`'s
 * `ParametricDef` doc: "origin at footprint center, y=0 at base, +Z = front face") to point along
 * `forwardXZ`. Only the X/Z components are read; Y is ignored - forward directions are always
 * horizontal in v1 (wall normals are near-horizontal by construction, since the wall-hit test is
 * `|normal.y| < .4`).
 */
export function yawFromForwardXZ(forwardXZ: Vector3): number {
  return Math.atan2(forwardXZ.x, forwardXZ.z);
}

/**
 * Intersects a ray with a horizontal (Y = constant) plane. This is plain math, never an injected
 * `RaycastFn` - there's nothing to fake in a test, a math plane needs no BVH/scene stand-in.
 * `selectMove.ts` uses this at `y = 0` for move-drags ("Move = drag against a virtual y=0 plane -
 * never the scan, to avoid jumping onto clutter" per the plan) and at the object's own height for
 * rotate-drags (the ring's plane). Returns null when the ray is (near-)parallel to the plane and
 * never crosses it.
 */
export function intersectHorizontalPlane(
  origin: Vector3,
  direction: Vector3,
  y: number,
): Vector3 | null {
  const plane = new Plane(new Vector3(0, 1, 0), -y);
  const ray = new Ray(origin, direction);
  const target = new Vector3();
  return ray.intersectPlane(plane, target) ? target.clone() : null;
}

/** `intersectHorizontalPlane` at y = 0 - the virtual ground plane move-drags always use. */
export function intersectGroundPlane(origin: Vector3, direction: Vector3): Vector3 | null {
  return intersectHorizontalPlane(origin, direction, 0);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Wraps an angle (radians) into `(-pi, pi]` - keeps accumulated yaw deltas (e.g. repeated
 * `[`/`]` nudges) from growing without bound. */
export function normalizeAngle(radians: number): number {
  const twoPi = Math.PI * 2;
  let a = radians % twoPi;
  if (a <= -Math.PI) a += twoPi;
  if (a > Math.PI) a -= twoPi;
  return a;
}

// ---------- rotate-ring geometry contract ----------
//
// The Y-ring rotation handle is a thin torus at the object's footprint radius + a fixed margin,
// lying flat in the object's own LOCAL XZ plane, parented under the object's group (so it
// inherits the object's world position/yaw for free - no special-case world-space math needed on
// either side). `scene/RotateRing.tsx` (rendering-engineer) must build its torus geometry from
// these exact values so its visual radius matches what `raycastObjects` in
// `scene/InteractionController.tsx` can actually hit: a torus of major radius
// `rotateRingRadius(dims)`, centered at the object's local origin, at local `y = ROTATE_RING_Y`.
// The mesh must be tagged `userData.shelvesObjectId = <objectId>` and
// `userData.shelvesPart = 'rotate-ring'` so the adapter's raycast can tell a ring hit from a body
// hit (see raycast.ts's `ObjectRaycastHit.part`) - this is the whole hit-test contract; nothing
// else about the ring's appearance (thickness, color, tube segments) matters to interaction/.

/** Local-space Y of the rotate-ring torus - just above the floor so it doesn't z-fight with the
 * footprint highlight. */
export const ROTATE_RING_Y = 0.02;

/** How far the ring's radius extends past the footprint's bounding circle. */
export const ROTATE_RING_MARGIN = 0.1;

/** The footprint's bounding-circle radius (half the diagonal of its width/depth footprint). */
export function footprintRadius(dims: Dims): number {
  return Math.hypot(dims.width, dims.depth) / 2;
}

/** The rotate-ring's major radius for an object of the given footprint - see the contract above. */
export function rotateRingRadius(dims: Dims): number {
  return footprintRadius(dims) + ROTATE_RING_MARGIN;
}
