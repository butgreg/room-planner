// Shared `object.dims`/`boundingSize(params)` resolution helper for scene/ components that need a
// placed object's real-world footprint (`PlacedObjects.tsx`, `RotateRing.tsx`,
// `SelectionFootprint.tsx`, `InteractionController.tsx`). Both the rotate-ring's rendered radius
// and its raycast hit-test radius must agree pixel-for-pixel, or clicking the visible ring would
// miss - importing this single implementation on both sides is what guarantees that.

import type { Dims, PlacedObject } from '@/core/types';
import { getParametricDef } from '@/parametric/registry';

/** Degrades to a small placeholder box if a parametric typeId is somehow missing from the
 * registry, matching the adapter's same fallback - never throws mid-render. */
export function boundingSizeForObject(object: PlacedObject): Dims {
  if (object.kind === 'asset') return object.dims;
  const def = getParametricDef(object.typeId);
  return def ? def.boundingSize(object.params) : { width: 0.1, depth: 0.1, height: 0.1 };
}
