// Pure snap-priority logic used by both `machines/place.ts` (ghost following) and
// `machines/selectMove.ts` (move-drags): wall snap (highest priority) -> object face/edge snap ->
// grid snap, each fed from an injected data source (raycastWalls / neighbors / gridSize) so this
// stays testable against synthetic geometry - same purity rule as every other `interaction/`
// module (three.js math types only, never app-local imports). Alt suspends every kind uniformly
// (`context.altSuspend`). 1.5x hysteresis prevents flicker once a snap engages - see
// `resolveSnap`'s "stick to the remembered target" branch below.
//
// This module is logic-only - the "visible accent flash on every snap" the plan calls for is a
// rendering-engineer/P6 concern; `SnapPoseResult.snappedTo` is exactly the field that visual
// needs, and it's threaded all the way out to `state/transient.ts` by
// `scene/InteractionController.tsx`, so wiring the flash later touches no logic here.

import { Vector3 } from 'three';
import { type Dims, yawFromForwardXZ } from './mathUtils';
import type { RaycastFn } from './raycast';

export type SnapKind = 'wall' | 'object' | 'grid';

/** A neighboring placed object's footprint, in the plain-data shape snap logic needs - never a
 * raw THREE object (see CLAUDE.md invariant #3 and the purity boundary). */
export interface SnapNeighbor {
  readonly id: string;
  readonly position: Vector3;
  /** Radians, Y-axis only - every placed object's rotation is a pure yaw quaternion in v1, see
   * `mathUtils.ts`'s module comment. */
  readonly yaw: number;
  readonly dims: Dims;
}

export interface SnapContext {
  /** Injected scan raycast for the 4 outward wall-snap rays - the same `RaycastFn` shape every
   * other machine uses (see `raycast.ts`), so `InteractionController` passes its one BVH
   * raycaster straight in. */
  readonly raycastWalls: RaycastFn;
  readonly neighbors: readonly SnapNeighbor[];
  /** `prefs.snapGrid` - an injected value, never read from the store directly (purity
   * boundary); `null` disables grid snapping entirely. */
  readonly gridSize: number | null;
  readonly altSuspend: boolean;
}

export interface SnapPoseInput {
  readonly rawPosition: Vector3;
  readonly rawYaw: number;
  readonly boundingSize: Dims;
}

export interface SnapCandidateMemory {
  readonly kind: SnapKind;
  readonly position: Vector3;
  readonly yaw: number;
}

export interface SnapPoseResult {
  readonly position: Vector3;
  readonly yaw: number;
  readonly snappedTo: SnapKind | null;
  /** Feed this back in as `previous` on the next call - carries the hysteresis "stuck" state. */
  readonly memory: SnapCandidateMemory | null;
}

// ---------- thresholds (meters / radians) ----------

/** "within ~12cm" per the plan. */
export const WALL_SNAP_DISTANCE = 0.12;
/** Generous wall-search ray length so a wall found while already snapped stays findable all the
 * way out to the hysteresis boundary (`WALL_SNAP_DISTANCE * SNAP_HYSTERESIS_MULTIPLIER`). */
export const WALL_SNAP_RAY_LENGTH = 1;
export const OBJECT_SNAP_DISTANCE = 0.08;
/** Neighbor footprints are only considered for edge-alignment when their yaws agree (parallel)
 * or differ by ~90 degrees (perpendicular) within this tolerance. */
export const OBJECT_SNAP_ANGLE_TOLERANCE = (5 * Math.PI) / 180;
/** Grid capture radius, expressed as a fraction of the grid cell - "half a cell" means every
 * point in the plane is within capture range of its nearest grid line. */
export const GRID_SNAP_CAPTURE_FRACTION = 0.5;
export const SNAP_HYSTERESIS_MULTIPLIER = 1.5;

export const ROTATION_SNAP_DEFAULT = Math.PI / 12; // 15 degrees
export const ROTATION_SNAP_FINE = Math.PI / 180; // 1 degree

export type RotationSnapMode = 'default' | 'fine' | 'free';

/** Shift -> 1 degree fine snap, Alt -> free (no snap), neither -> 15 degree default. Alt wins
 * over Shift if somehow both are held, matching "Alt suspends all snapping" as the strongest
 * modifier everywhere else in this module. */
export function rotationSnapModeFromModifiers(shift: boolean, alt: boolean): RotationSnapMode {
  if (alt) return 'free';
  if (shift) return 'fine';
  return 'default';
}

export function snapYaw(rawYaw: number, mode: RotationSnapMode): number {
  if (mode === 'free') return rawYaw;
  const step = mode === 'fine' ? ROTATION_SNAP_FINE : ROTATION_SNAP_DEFAULT;
  return Math.round(rawYaw / step) * step;
}

// ---------- candidate search ----------

interface Candidate {
  readonly position: Vector3;
  readonly yaw: number;
  /** How far `rawPosition` is from this candidate's target - what threshold/hysteresis compares
   * against. */
  readonly distance: number;
}

/** 4 outward rays from the footprint's face centers (+X/-X/+Z/-Z in the footprint's own frame,
 * rotated by `rawYaw` into world space), each checking for a nearby wall. Returns the closest
 * face's candidate (flush position + wall-normal-aligned yaw), or null if no face's ray finds a
 * wall within `WALL_SNAP_RAY_LENGTH`. */
function findWallSnapCandidate(input: SnapPoseInput, raycastWalls: RaycastFn): Candidate | null {
  const halfW = input.boundingSize.width / 2;
  const halfD = input.boundingSize.depth / 2;
  const cos = Math.cos(input.rawYaw);
  const sin = Math.sin(input.rawYaw);
  const rotateY = (x: number, z: number): [number, number] => [
    x * cos + z * sin,
    -x * sin + z * cos,
  ];

  const faces: { local: [number, number]; outward: [number, number] }[] = [
    { local: [halfW, 0], outward: [1, 0] },
    { local: [-halfW, 0], outward: [-1, 0] },
    { local: [0, halfD], outward: [0, 1] },
    { local: [0, -halfD], outward: [0, -1] },
  ];

  let best: Candidate | null = null;
  for (const face of faces) {
    const [localX, localZ] = rotateY(face.local[0], face.local[1]);
    const [outX, outZ] = rotateY(face.outward[0], face.outward[1]);
    const faceCenter = input.rawPosition.clone().add(new Vector3(localX, 0, localZ));
    const outward = new Vector3(outX, 0, outZ);
    const hit = raycastWalls(faceCenter, outward);
    if (!hit) continue;
    const distance = hit.point.distanceTo(faceCenter);
    if (distance > WALL_SNAP_RAY_LENGTH) continue;
    if (best && distance >= best.distance) continue;
    const position = input.rawPosition.clone().addScaledVector(outward, distance);
    // Front face (+Z, per the generator convention) points away from the wall it's flush
    // against, i.e. along the wall's outward-facing normal.
    const yaw = yawFromForwardXZ(hit.normal);
    best = { position, yaw, distance };
  }
  return best;
}

function angleDiffMod90(radians: number): number {
  const mod = ((radians % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
  return Math.min(mod, Math.PI / 2 - mod);
}

/**
 * Parallel/perpendicular edge-abutment against neighboring footprints. Only neighbors whose yaw
 * is nearly parallel or perpendicular to `rawYaw` are considered (within
 * `OBJECT_SNAP_ANGLE_TOLERANCE`) - at that point both footprints are close enough to axis-aligned
 * relative to each other that using unrotated world-space half-extents for the edge distances is
 * an accurate v1 approximation (not a full OBB-vs-OBB edge search).
 */
function findObjectSnapCandidate(
  input: SnapPoseInput,
  neighbors: readonly SnapNeighbor[],
): Candidate | null {
  const halfW = input.boundingSize.width / 2;
  const halfD = input.boundingSize.depth / 2;

  let best: Candidate | null = null;
  for (const neighbor of neighbors) {
    if (angleDiffMod90(input.rawYaw - neighbor.yaw) > OBJECT_SNAP_ANGLE_TOLERANCE) continue;
    const nHalfW = neighbor.dims.width / 2;
    const nHalfD = neighbor.dims.depth / 2;

    const xTargets = [neighbor.position.x - nHalfW - halfW, neighbor.position.x + nHalfW + halfW];
    const zTargets = [neighbor.position.z - nHalfD - halfD, neighbor.position.z + nHalfD + halfD];

    for (const target of xTargets) {
      const distance = Math.abs(input.rawPosition.x - target);
      if (best && distance >= best.distance) continue;
      const position = new Vector3(target, input.rawPosition.y, input.rawPosition.z);
      best = { position, yaw: input.rawYaw, distance };
    }
    for (const target of zTargets) {
      const distance = Math.abs(input.rawPosition.z - target);
      if (best && distance >= best.distance) continue;
      const position = new Vector3(input.rawPosition.x, input.rawPosition.y, target);
      best = { position, yaw: input.rawYaw, distance };
    }
  }
  return best;
}

function findGridSnapCandidate(input: SnapPoseInput, gridSize: number): Candidate {
  const x = Math.round(input.rawPosition.x / gridSize) * gridSize;
  const z = Math.round(input.rawPosition.z / gridSize) * gridSize;
  const position = new Vector3(x, input.rawPosition.y, z);
  const distance = Math.hypot(input.rawPosition.x - x, input.rawPosition.z - z);
  return { position, yaw: input.rawYaw, distance };
}

function thresholdFor(kind: SnapKind, context: SnapContext): number {
  if (kind === 'wall') return WALL_SNAP_DISTANCE;
  if (kind === 'object') return OBJECT_SNAP_DISTANCE;
  return context.gridSize ? context.gridSize * GRID_SNAP_CAPTURE_FRACTION : 0;
}

function toResult(kind: SnapKind, candidate: Candidate): SnapPoseResult {
  return {
    position: candidate.position,
    yaw: candidate.yaw,
    snappedTo: kind,
    memory: { kind, position: candidate.position, yaw: candidate.yaw },
  };
}

function unsnapped(input: SnapPoseInput): SnapPoseResult {
  return { position: input.rawPosition, yaw: input.rawYaw, snappedTo: null, memory: null };
}

/**
 * Resolves a raw (pre-snap) footprint pose against the wall -> object -> grid priority stack,
 * with 1.5x hysteresis: once snapped to a target, the pose *stays* snapped to that exact
 * remembered target until the raw input moves further than `threshold * 1.5` away from it - only
 * then does a fresh priority search run (using the normal, non-multiplied thresholds). This is
 * what prevents flicker right at a snap boundary: a value that wobbles across the base threshold
 * doesn't cause the snap to repeatedly engage/disengage.
 */
export function resolveSnap(
  input: SnapPoseInput,
  context: SnapContext,
  previous: SnapCandidateMemory | null,
): SnapPoseResult {
  if (context.altSuspend) return unsnapped(input);

  if (previous) {
    const threshold = thresholdFor(previous.kind, context) * SNAP_HYSTERESIS_MULTIPLIER;
    const distance = Math.hypot(
      input.rawPosition.x - previous.position.x,
      input.rawPosition.z - previous.position.z,
    );
    if (distance <= threshold) {
      return {
        position: previous.position,
        yaw: previous.yaw,
        snappedTo: previous.kind,
        memory: previous,
      };
    }
  }

  const wall = findWallSnapCandidate(input, context.raycastWalls);
  if (wall && wall.distance <= WALL_SNAP_DISTANCE) return toResult('wall', wall);

  const object = findObjectSnapCandidate(input, context.neighbors);
  if (object && object.distance <= OBJECT_SNAP_DISTANCE) return toResult('object', object);

  if (context.gridSize) {
    const grid = findGridSnapCandidate(input, context.gridSize);
    if (grid.distance <= context.gridSize * GRID_SNAP_CAPTURE_FRACTION)
      return toResult('grid', grid);
  }

  return unsnapped(input);
}
