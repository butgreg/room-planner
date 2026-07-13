// Selection feedback technique from the plan's "Selection & feedback" section: "cloned material +
// emissive accent tint" (no postprocessing/OutlinePass - see that section's rationale). This
// module is the one place that clones/restores mesh materials for the highlight, so
// `ParametricObjectView.tsx` and `AssetPlaceholder.tsx` share exactly one implementation and never
// touch `parametric/materials.ts`'s shared, cached singletons directly.
//
// Contract: `setSelectionHighlight(root, true)` clones each descendant Mesh's CURRENT material
// (only once - repeat calls while already selected are no-ops) and tags the mesh via
// `userData.shelvesOriginalMaterial` with the material it replaced, so the same mesh can always be
// restored later regardless of how many times this runs. `setSelectionHighlight(root, false)`
// (equivalently `clearSelectionHighlight`) restores the original material and disposes the clone -
// the clone is exclusively owned by this one mesh (never shared/cached), so disposing it here,
// directly, is correct and is NOT a `core/dispose.ts` chokepoint concern (that chokepoint is
// scoped to geometries/textures, and explicitly never disposes materials - see its header comment).
//
// Callers that are about to discard a highlighted group entirely (regenerate-on-param-change,
// delete, unmount) MUST call `clearSelectionHighlight` first, before disposing geometry, so the
// clone is freed exactly once and the mesh ends up referencing its original (undisposed, shared)
// material rather than a disposed clone.

import type { Object3D } from 'three';
import { Color, Mesh, MeshStandardMaterial } from 'three';
import { ACCENT_COLOR } from './toolVisuals';

export const SELECTION_EMISSIVE_INTENSITY = 0.28;

interface SelectionHighlightUserData {
  shelvesOriginalMaterial?: MeshStandardMaterial;
}

/**
 * Applies or removes the selected-object emissive tint on every `MeshStandardMaterial`-backed
 * mesh under `root` (multi-material meshes and non-standard materials are left untouched -
 * every parametric/placeholder mesh in this app uses a single `MeshStandardMaterial`, see
 * `parametric/materials.ts`). Safe to call repeatedly with the same `selected` value.
 */
export function setSelectionHighlight(root: Object3D, selected: boolean): void {
  root.traverse((obj) => {
    if (!(obj instanceof Mesh)) return;
    const material = obj.material;
    if (Array.isArray(material)) return;
    const userData = obj.userData as SelectionHighlightUserData;

    if (selected) {
      if (userData.shelvesOriginalMaterial) return; // already highlighted
      if (!(material instanceof MeshStandardMaterial)) return;
      const clone = material.clone();
      clone.emissive = new Color(ACCENT_COLOR);
      clone.emissiveIntensity = SELECTION_EMISSIVE_INTENSITY;
      userData.shelvesOriginalMaterial = material;
      obj.material = clone;
    } else {
      const original = userData.shelvesOriginalMaterial;
      if (!original) return;
      const clone = obj.material;
      obj.material = original;
      delete userData.shelvesOriginalMaterial;
      if (!Array.isArray(clone)) clone.dispose();
    }
  });
}

/** Convenience alias for the "remove highlight" direction - reads better at call sites that only
 * ever clear (never apply) a highlight, e.g. right before disposing a discarded group. */
export function clearSelectionHighlight(root: Object3D): void {
  setSelectionHighlight(root, false);
}
