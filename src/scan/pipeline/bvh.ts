// three-mesh-bvh bounds tree construction, one per mesh geometry, attached as
// `geometry.boundsTree` (the convention the accelerated raycast helpers expect). Skipped for
// point clouds - three-mesh-bvh has no bounds-tree support for Points; the plan instead uses
// GPU ID-pick for point-cloud snapping (a `scene/` concern, not this pipeline).
//
// TODO(perf, later): this build is synchronous on the main thread, which is fine for P1 fixture
// and typical real-scan sizes but will visibly stall on a multi-million-triangle mesh. three-mesh-
// bvh ships a `ParallelMeshBVHWorker` (see the plan) for exactly this - move to it once the P1
// progress-overlay/worker-orchestration plumbing exists to report a "bvh" stage percentage.

import { type Group, Mesh } from 'three';
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh';

// A `geometry.boundsTree` is only ever consulted if `Mesh.raycast` knows to look for one - the
// stock three.js `Mesh.raycast` walks every triangle. This module-level patch (idempotent; three
// only ever loads once) is what makes `raycaster.firstHitOnly = true` + `intersectObject(...)`
// actually use the BVH instead of silently falling back to a full triangle-soup raycast. It has
// to happen exactly once, before any raycast against a bounds-tree mesh - attaching it here (next
// to the bounds-tree construction it depends on) keeps that invariant in one place instead of
// relying on every raycasting call site to remember it.
Mesh.prototype.raycast = acceleratedRaycast;

/** Builds and attaches a MeshBVH to every Mesh (non-Points) child's geometry, in place. */
export function buildBoundsTrees(group: Group): void {
  group.traverse((obj) => {
    if (!(obj instanceof Mesh)) return;
    const geometry = obj.geometry;
    if (geometry.boundsTree) return; // already built
    geometry.boundsTree = new MeshBVH(geometry);
  });
}
