// Shared raycasting types for interaction/ tool machines. Raycasting itself is *injected*, never
// performed here - see CLAUDE.md's purity boundary invariant: `interaction/` imports nothing
// app-local and never imports React, the DOM, or three-mesh-bvh, only three.js math types. Real
// BVH raycasts against the mounted scan happen in `scene/InteractionController.tsx`, which
// implements `RaycastFn` and passes it into each machine factory; tests implement fake
// raycasters over synthetic planes/boxes instead.

import type { Vector3 } from 'three';

/** A world-space ray, expressed as an origin + normalized direction. */
export interface Ray {
  readonly origin: Vector3;
  readonly direction: Vector3;
}

/** What a raycast hit against the scan (or, later, a placed object) reports back. */
export interface RaycastHit {
  readonly point: Vector3;
  readonly normal: Vector3;
  /** Present when the hit was against a placed object rather than the bare scan (P3+). */
  readonly objectId?: string;
}

/** `null` means the ray missed everything the caller considers raycastable. */
export type RaycastFn = (origin: Vector3, direction: Vector3) => RaycastHit | null;

/**
 * What a raycast against placed-object meshes (as opposed to the bare scan) reports back. `part`
 * distinguishes a hit on the object's own body from a hit on its rotate-ring handle - see
 * `mathUtils.ts`'s rotate-ring geometry contract for the exact torus geometry rendering-engineer
 * builds and the `userData` tags `scene/InteractionController.tsx` reads to fill this in.
 */
export interface ObjectRaycastHit {
  readonly objectId: string;
  readonly part: 'body' | 'rotate-ring';
  readonly point: Vector3;
  readonly normal: Vector3;
}

/**
 * Injected separately from `RaycastFn` because the adapter queries a different THREE object set
 * (placed-object meshes + the selected object's rotate ring, not the scan mesh) - see
 * `gestures.ts`'s `arbitratePointerDown`, which is this function's primary consumer. `null` means
 * the ray missed every placed object and every rotate-ring handle.
 */
export type RaycastObjectsFn = (origin: Vector3, direction: Vector3) => ObjectRaycastHit | null;
