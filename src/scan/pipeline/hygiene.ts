// Format-specific cleanup, plus (as a necessary and documented deviation - see ingest.ts) the
// construction of a renderable THREE.Group/Mesh/Points from the raw typed-array buffers the
// geometry worker hands back for PLY/STL. The task list does not name a separate "build a mesh
// from worker buffers" stage, and this is the most natural home for it since hygiene is the first
// stage that needs the buffers as live BufferGeometry attributes anyway.
//
// STL: mergeVertices() then computeVertexNormals() - STL has no shared-vertex topology by
// format design (every triangle repeats its 3 verts), so normals must be computed post-merge.
// PLY mesh: compute normals only if the file didn't provide them; convert vertex colors sRGB ->
// linear IN PLACE (PLYLoader does not do this - skipping it produces washed-out colors, per the
// plan). PLY with no face index is a point cloud: skip normals entirely, they're meaningless for
// unstructured points and no material in the render policy uses them.

import { BufferAttribute, BufferGeometry, Group, Mesh, Points } from 'three';
import { mergeVertices } from 'three-stdlib';
import type { ParsedAttributeBuffers } from '../loaders/workerClient';

export interface HygieneResult {
  group: Group;
  isPointCloud: boolean;
  hasVertexColors: boolean;
}

function srgbToLinearInPlace(color: Float32Array, itemSize: number): void {
  const channels = Math.min(itemSize, 3); // never touch alpha
  for (let i = 0; i < color.length; i += itemSize) {
    for (let c = 0; c < channels; c++) {
      const v: number = color[i + c] ?? 0;
      color[i + c] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }
  }
}

function buildGeometry(buffers: ParsedAttributeBuffers): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(buffers.position, 3));
  if (buffers.normal) {
    geometry.setAttribute('normal', new BufferAttribute(buffers.normal, 3));
  }
  if (buffers.color && buffers.colorItemSize) {
    geometry.setAttribute('color', new BufferAttribute(buffers.color, buffers.colorItemSize));
  }
  if (buffers.index) {
    geometry.setIndex(new BufferAttribute(buffers.index, 1));
  }
  return geometry;
}

export function runStlHygiene(buffers: ParsedAttributeBuffers): HygieneResult {
  let geometry = buildGeometry(buffers);
  geometry = mergeVertices(geometry);
  geometry.computeVertexNormals();

  const group = new Group();
  group.name = 'scan-root';
  group.add(new Mesh(geometry));
  return { group, isPointCloud: false, hasVertexColors: false };
}

export function runPlyHygiene(buffers: ParsedAttributeBuffers): HygieneResult {
  const geometry = buildGeometry(buffers);
  const hasVertexColors = geometry.hasAttribute('color');

  if (hasVertexColors) {
    const colorAttr = geometry.getAttribute('color') as BufferAttribute;
    srgbToLinearInPlace(colorAttr.array as Float32Array, colorAttr.itemSize);
    colorAttr.needsUpdate = true;
  }

  const group = new Group();
  group.name = 'scan-root';

  if (buffers.isPointCloud) {
    // No face index: an unstructured point cloud. Normals are meaningless here and are skipped
    // entirely, per the plan.
    group.add(new Points(geometry));
    return { group, isPointCloud: true, hasVertexColors };
  }

  if (!geometry.hasAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  group.add(new Mesh(geometry));
  return { group, isPointCloud: false, hasVertexColors };
}
