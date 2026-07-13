// Single disposal chokepoint (invariant #6 in CLAUDE.md). All BufferGeometry/texture disposal
// in the app routes through here. Materials are shared/cached (see parametric/materials.ts and
// scan/pipeline/materials.ts) and are NEVER disposed by this helper - only geometries and the
// textures they exclusively own.

import type { Material, Object3D, Texture } from 'three';

interface DisposableGeometry {
  dispose(): void;
  boundsTree?: { dispose?: () => void } | null;
}

function disposeMaterialTextures(material: Material, seen: Set<Texture>): void {
  for (const key of Object.keys(material) as (keyof Material)[]) {
    const value = material[key];
    if (value && typeof value === 'object' && (value as Texture).isTexture) {
      const texture = value as Texture;
      // Module-level singleton textures (e.g. scan/pipeline/materials.ts's shared neutral-clay
      // matcap) are marked `userData.shared` and must never be disposed here - they outlive any
      // single scan/mesh and are reused across future loads.
      if (texture.userData?.shared) continue;
      if (!seen.has(texture)) {
        seen.add(texture);
        texture.dispose();
      }
    }
  }
}

/**
 * Traverses `root`, disposing every mesh/points geometry (and its BVH bounds tree, if any) plus
 * any textures owned by per-mesh materials encountered along the way. Never disposes materials
 * themselves - callers that own cached/shared materials must not pass those meshes here, or must
 * accept that only the geometry+textures are freed.
 */
export function disposeGeometries(root: Object3D): void {
  const seenTextures = new Set<Texture>();
  const seenGeometries = new Set<DisposableGeometry>();

  root.traverse((obj) => {
    const geometry = (obj as unknown as { geometry?: DisposableGeometry }).geometry;
    if (geometry && !seenGeometries.has(geometry)) {
      seenGeometries.add(geometry);
      geometry.boundsTree?.dispose?.();
      geometry.dispose();
    }

    const material = (obj as unknown as { material?: Material | Material[] }).material;
    if (material) {
      const materials = Array.isArray(material) ? material : [material];
      for (const mat of materials) {
        disposeMaterialTextures(mat, seenTextures);
      }
    }
  });
}
