// GLB consolidation: bakes each mesh's world matrix into its geometry and flattens the loaded
// glTF scene hierarchy into a single flat Group of Meshes. This keeps downstream pipeline stages
// (hygiene, units, orient, decimate, bvh) uniform across formats - they only ever deal with a
// flat list of meshes with identity local transforms, never a hierarchy.

import { Group, Mesh, type Object3D } from 'three';

/**
 * Traverses `scene`, bakes each mesh's accumulated matrixWorld into a *clone* of its geometry
 * (never mutates the source geometry from the GLTFLoader cache), resets the new mesh's local
 * transform to identity, and collects the results into a new flat Group. The original material
 * reference is preserved on each new mesh so pipeline/materials.ts can inspect it (texture maps
 * etc.) before replacing it with the scan material policy.
 */
export function consolidateGlbScene(scene: Object3D): Group {
  scene.updateMatrixWorld(true);

  const flat = new Group();
  flat.name = 'scan-root';

  scene.traverse((obj) => {
    if (!(obj instanceof Mesh)) return;

    const geometry = obj.geometry.clone();
    geometry.applyMatrix4(obj.matrixWorld);
    // applyMatrix4 already folds in any non-uniform scale/shear into the vertex data, so normals
    // need recomputation only if they end up denormalized - three's applyMatrix4 renormalizes
    // the normal attribute internally via the normal matrix, so this is safe as-is.

    const baked = new Mesh(geometry, obj.material);
    baked.name = obj.name;
    flat.add(baked);
  });

  return flat;
}
