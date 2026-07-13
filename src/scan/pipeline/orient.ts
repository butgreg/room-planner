// Up-axis detection + floor/center detection.
//
// GLB trusts its declared Y-up (glTF spec mandates it) - upCorrection is always 'none'.
// PLY/STL meshes: sample up to 100k triangles (area-weighted), bucket each triangle's face
// normal by its dominant axis + sign, further split by a quantized coordinate along that axis
// (so coplanar patches at the same "depth" merge into one bucket, but parallel planes at
// different depths - e.g. each of the 4 walls, or floor vs. ceiling - stay separate buckets).
// Take the single bucket with the greatest weighted area across the whole mesh: that is the
// largest individual flat surface, which in a room scan is reliably the floor even when the
// walls collectively out-area it (summing per-axis, as a naive whole-axis vote would, lets 4
// walls together outweigh the one floor - see orient.test.ts / ingest.test.ts fixtures for a
// concrete case). If that winning bucket's axis is Z, apply a -90 deg rotation about X
// ("z-to-y").
// PLY point clouds have no faces/normals to histogram, so up-axis correction is skipped for them
// (upCorrection 'none') - see the deviation note in ingest.ts.
//
// Floor detection (all formats, post up-axis decision): area-weighted histogram of height values
// in 2cm bins; the floor is the strongest peak within the lowest 15% of the observed height
// range. centerXZ is the bbox center on the two horizontal axes. Both are computed in raw
// source-local units, in the coordinate frame *after* the up-axis rotation but *before*
// unitScale - matching ScanNormalization.floorY's "source-local, pre-transform" contract.

import { type BufferGeometry, type Group, Mesh, Points } from 'three';

export type UpCorrection = 'none' | 'z-to-y';

export interface OrientResult {
  upCorrection: UpCorrection;
  floorY: number;
  centerXZ: [number, number];
}

const MAX_SAMPLED_TRIANGLES = 100_000;
const MAX_SAMPLED_POINTS = 200_000;
const FLOOR_BIN_SIZE_M = 0.02;
const FLOOR_SEARCH_FRACTION = 0.15;

interface SampledTriangle {
  area: number;
  normal: readonly [number, number, number];
  centroid: readonly [number, number, number];
}

function collectMeshes(group: Group): Mesh[] {
  const meshes: Mesh[] = [];
  group.traverse((obj) => {
    if (obj instanceof Mesh) meshes.push(obj);
  });
  return meshes;
}

function collectPointsObjects(group: Group): Points[] {
  const points: Points[] = [];
  group.traverse((obj) => {
    if (obj instanceof Points) points.push(obj);
  });
  return points;
}

function triangleCount(geometry: BufferGeometry): number {
  const index = geometry.getIndex();
  const position = geometry.getAttribute('position');
  const vertCount = index ? index.count : position.count;
  return Math.floor(vertCount / 3);
}

function sampleTrianglesFromMeshes(meshes: Mesh[]): SampledTriangle[] {
  const totalTriangles = meshes.reduce((sum, mesh) => sum + triangleCount(mesh.geometry), 0);
  if (totalTriangles === 0) return [];

  const stride = Math.max(1, Math.floor(totalTriangles / MAX_SAMPLED_TRIANGLES));
  const samples: SampledTriangle[] = [];

  for (const mesh of meshes) {
    const geometry = mesh.geometry;
    const index = geometry.getIndex();
    const position = geometry.getAttribute('position');
    const triCount = triangleCount(geometry);

    for (let t = 0; t < triCount; t += stride) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      const ax = position.getX(i0);
      const ay = position.getY(i0);
      const az = position.getZ(i0);
      const bx = position.getX(i1);
      const by = position.getY(i1);
      const bz = position.getZ(i1);
      const cx0 = position.getX(i2);
      const cy0 = position.getY(i2);
      const cz0 = position.getZ(i2);

      const ux = bx - ax;
      const uy = by - ay;
      const uz = bz - az;
      const vx = cx0 - ax;
      const vy = cy0 - ay;
      const vz = cz0 - az;

      // cross(u, v) / 2 = triangle area vector (magnitude = area, direction = normal * area).
      const cx = uy * vz - uz * vy;
      const cy = uz * vx - ux * vz;
      const cz = ux * vy - uy * vx;
      const crossLen = Math.hypot(cx, cy, cz);
      if (crossLen === 0) continue; // degenerate triangle

      const area = crossLen / 2;
      const normal: [number, number, number] = [cx / crossLen, cy / crossLen, cz / crossLen];
      const centroid: [number, number, number] = [
        (ax + bx + cx0) / 3,
        (ay + by + cy0) / 3,
        (az + bz + cz0) / 3,
      ];

      samples.push({ area, normal, centroid });
    }
  }

  return samples;
}

// Number of bins to split each axis's centroid range into when grouping sampled triangles into
// candidate flat patches. Coarse enough that all triangles belonging to one physical wall/floor/
// ceiling fall in the same bin, fine enough that distinct parallel surfaces (floor vs. ceiling,
// or opposite walls) land in different bins. Expressed as a fixed bin *count* (not an absolute
// distance) so this stays correct regardless of the file's raw unit scale (mm, cm, m, decimeters,
// ...) - orient.ts runs before unitScale is known/applied.
const PATCH_BIN_COUNT = 50;

type CardinalAxis = 'x' | 'y' | 'z';

/**
 * Largest-single-flat-surface vote over sampled face normals. Naively summing area per dominant
 * axis (across the whole mesh) is wrong for typical room proportions: the walls collectively
 * out-area the floor, so a whole-axis sum picks a wall-normal axis as "up" instead of the floor.
 * Instead, bucket triangles by (dominant normal axis, normal sign, quantized position along that
 * axis) so that each physical surface - the floor, the ceiling, each individual wall - gets its
 * own bucket instead of being merged with parallel/opposite surfaces. The axis whose single
 * largest bucket (not summed total) has the greatest area is the "up-like" axis: in a room scan
 * the floor is reliably the single largest flat surface even when the 4 walls combined exceed it.
 */
function detectUpAxis(meshes: Mesh[]): UpCorrection {
  const samples = sampleTrianglesFromMeshes(meshes);
  if (samples.length === 0) return 'none';

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const { centroid } of samples) {
    if (centroid[0] < minX) minX = centroid[0];
    if (centroid[0] > maxX) maxX = centroid[0];
    if (centroid[1] < minY) minY = centroid[1];
    if (centroid[1] > maxY) maxY = centroid[1];
    if (centroid[2] < minZ) minZ = centroid[2];
    if (centroid[2] > maxZ) maxZ = centroid[2];
  }
  const rangeX = maxX - minX || 1;
  const rangeY = maxY - minY || 1;
  const rangeZ = maxZ - minZ || 1;

  const patchAreas = new Map<string, number>();
  const bestPatchAreaByAxis: Record<CardinalAxis, number> = { x: 0, y: 0, z: 0 };

  for (const { area, normal, centroid } of samples) {
    const ax = Math.abs(normal[0]);
    const ay = Math.abs(normal[1]);
    const az = Math.abs(normal[2]);

    let axis: CardinalAxis;
    let normalComponent: number;
    let coord: number;
    let min: number;
    let range: number;
    if (ax >= ay && ax >= az) {
      axis = 'x';
      normalComponent = normal[0];
      coord = centroid[0];
      min = minX;
      range = rangeX;
    } else if (ay >= ax && ay >= az) {
      axis = 'y';
      normalComponent = normal[1];
      coord = centroid[1];
      min = minY;
      range = rangeY;
    } else {
      axis = 'z';
      normalComponent = normal[2];
      coord = centroid[2];
      min = minZ;
      range = rangeZ;
    }

    const sign = normalComponent >= 0 ? '+' : '-';
    const bin = Math.min(
      PATCH_BIN_COUNT - 1,
      Math.floor(((coord - min) / range) * PATCH_BIN_COUNT),
    );
    const key = `${axis}${sign}${bin}`;

    const patchArea = (patchAreas.get(key) ?? 0) + area;
    patchAreas.set(key, patchArea);
    if (patchArea > bestPatchAreaByAxis[axis]) bestPatchAreaByAxis[axis] = patchArea;
  }

  const { x, y, z } = bestPatchAreaByAxis;
  if (z > y && z > x) return 'z-to-y';
  return 'none';
}

/** Maps a raw (pre-rotation) point to [x-axis, height-axis, z-axis] values in the *corrected*
 * frame, without actually rotating any geometry (normalization is a stored transform, never
 * baked in). For 'z-to-y': new Y = old Z, new Z = -old Y (matches a -90 deg rotation about X). */
function correctedAxes(
  x: number,
  y: number,
  z: number,
  upCorrection: UpCorrection,
): [number, number, number] {
  if (upCorrection === 'z-to-y') return [x, z, -y];
  return [x, y, z];
}

function floorAndCenterFromWeightedSamples(
  samples: { weight: number; x: number; height: number; z: number }[],
): OrientResult {
  if (samples.length === 0) {
    return { upCorrection: 'none', floorY: 0, centerXZ: [0, 0] };
  }

  let minH = Infinity;
  let maxH = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const s of samples) {
    if (s.height < minH) minH = s.height;
    if (s.height > maxH) maxH = s.height;
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.z < minZ) minZ = s.z;
    if (s.z > maxZ) maxZ = s.z;
  }

  const centerXZ: [number, number] = [(minX + maxX) / 2, (minZ + maxZ) / 2];

  const range = maxH - minH;
  if (range <= 0) {
    return { upCorrection: 'none', floorY: minH, centerXZ };
  }

  const binCount = Math.max(1, Math.ceil(range / FLOOR_BIN_SIZE_M));
  const bins = new Float64Array(binCount);
  for (const s of samples) {
    const bin = Math.min(binCount - 1, Math.floor((s.height - minH) / FLOOR_BIN_SIZE_M));
    bins[bin] = (bins[bin] ?? 0) + s.weight;
  }

  const searchLimit = Math.max(1, Math.ceil(binCount * FLOOR_SEARCH_FRACTION));
  let bestBin = 0;
  let bestWeight = -Infinity;
  for (let b = 0; b < searchLimit; b++) {
    const weight = bins[b] ?? 0;
    if (weight > bestWeight) {
      bestWeight = weight;
      bestBin = b;
    }
  }

  const floorY = minH + (bestBin + 0.5) * FLOOR_BIN_SIZE_M;
  return { upCorrection: 'none', floorY, centerXZ };
}

/**
 * Full orient stage for one scan. `trustYUp` is true for GLB (skips up-axis detection entirely).
 */
export function orientScan(group: Group, trustYUp: boolean): OrientResult {
  const meshes = collectMeshes(group);
  const upCorrection: UpCorrection = trustYUp ? 'none' : detectUpAxis(meshes);

  if (meshes.length > 0) {
    const triSamples = sampleTrianglesFromMeshes(meshes);
    const weighted = triSamples.map(({ area, centroid }) => {
      const [x, height, z] = correctedAxes(centroid[0], centroid[1], centroid[2], upCorrection);
      return { weight: area, x, height, z };
    });
    const result = floorAndCenterFromWeightedSamples(weighted);
    return { ...result, upCorrection };
  }

  // Point cloud: no triangles/area. Fall back to an unweighted histogram over (a stride-sampled
  // subset of) the raw points themselves.
  const pointsObjects = collectPointsObjects(group);
  const totalPoints = pointsObjects.reduce(
    (sum, p) => sum + p.geometry.getAttribute('position').count,
    0,
  );
  const stride = Math.max(1, Math.floor(totalPoints / MAX_SAMPLED_POINTS));
  const weighted: { weight: number; x: number; height: number; z: number }[] = [];
  for (const p of pointsObjects) {
    const position = p.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i += stride) {
      const [x, height, z] = correctedAxes(
        position.getX(i),
        position.getY(i),
        position.getZ(i),
        upCorrection,
      );
      weighted.push({ weight: 1, x, height, z });
    }
  }
  const result = floorAndCenterFromWeightedSamples(weighted);
  return { ...result, upCorrection };
}
