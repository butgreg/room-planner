// Decimation: if the whole scan exceeds 5M triangles, run MeshoptSimplifier per-mesh to bring the
// total down to a 2M-triangle target (proportionally split across meshes by their share of the
// original triangle count). This is a synchronous-per-call but promise-returning stage (the
// simplifier WASM module needs `MeshoptSimplifier.ready` first).

import { MeshoptSimplifier } from 'meshoptimizer';
import { BufferAttribute, type BufferGeometry, type Group, Mesh } from 'three';

const TRIANGLE_LIMIT = 5_000_000;
const TARGET_TRIANGLES = 2_000_000;
// Generous relative error budget so the simplifier prioritizes hitting the target triangle count
// (a hard perf requirement) over preserving fine detail - acceptable for a 5M+ tri scan mesh that
// is by definition beyond what the viewport can usefully show anyway.
const TARGET_ERROR = 1;

function triangleCountOf(geometry: BufferGeometry): number {
  const index = geometry.getIndex();
  const position = geometry.getAttribute('position');
  const vertCount = index ? index.count : position.count;
  return Math.floor(vertCount / 3);
}

function toIndicesArray(geometry: BufferGeometry): Uint32Array {
  const index = geometry.getIndex();
  if (index) {
    return index.array instanceof Uint32Array ? index.array : Uint32Array.from(index.array);
  }
  const position = geometry.getAttribute('position');
  const sequential = new Uint32Array(position.count);
  for (let i = 0; i < position.count; i++) sequential[i] = i;
  return sequential;
}

function simplifyMesh(mesh: Mesh, ratio: number): void {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute('position');
  const positions =
    position.array instanceof Float32Array ? position.array : Float32Array.from(position.array);

  const indices = toIndicesArray(geometry);
  const triCount = Math.floor(indices.length / 3);
  const targetTriCount = Math.max(1, Math.round(triCount * ratio));
  const targetIndexCount = targetTriCount * 3;
  if (targetIndexCount >= indices.length) return; // already under target, nothing to do

  const [simplifiedIndices] = MeshoptSimplifier.simplify(
    indices,
    positions,
    3,
    targetIndexCount,
    TARGET_ERROR,
  );

  geometry.setIndex(new BufferAttribute(simplifiedIndices, 1));
  if (geometry.hasAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

/** Returns true if decimation ran (i.e. the scan exceeded the 5M triangle threshold). */
export async function decimateIfNeeded(group: Group): Promise<boolean> {
  const meshes: Mesh[] = [];
  group.traverse((obj) => {
    if (obj instanceof Mesh) meshes.push(obj);
  });

  const totalTriangles = meshes.reduce((sum, mesh) => sum + triangleCountOf(mesh.geometry), 0);
  if (totalTriangles <= TRIANGLE_LIMIT) return false;

  await MeshoptSimplifier.ready;
  const ratio = TARGET_TRIANGLES / totalTriangles;
  for (const mesh of meshes) {
    simplifyMesh(mesh, ratio);
  }
  return true;
}
