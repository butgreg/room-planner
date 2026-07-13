// Ingest orchestrator: File -> ScanInfo, running the full pipeline in order:
//   read/parse (loaders/loadScanFile.ts)
//   -> consolidate (GLB only) / hygiene+build (PLY/STL)      [stages 5-6]
//   -> materials                                              [stage 7]
//   -> units                                                  [stage 8]
//   -> orient (up-axis + floor + center)                      [stage 9]
//   -> decimate                                                [stage 10]
//   -> bvh                                                     [stage 11]
// then composes the ScanNormalization transform and applies it ONLY to the root Group's matrix
// (position/quaternion/scale) - normalization is never baked into geometry, so recalibration
// (P2) stays instant and lossless.
//
// This is the main entry point the UI layer calls: `ingestScanFile(file, onProgress)`.

import { Box3, type BufferGeometry, type Group, Mesh, Points, Quaternion, Vector3 } from 'three';
import { sha256Hex } from '@/core/hash';
import type { ScanFormat, ScanInfo, ScanNormalization, ScanStats } from '@/core/types';
import { registerScan } from '@/scan/assets';
import { type LoadProgress, loadScanFile } from '../loaders/loadScanFile';
import { buildBoundsTrees } from './bvh';
import { consolidateGlbScene } from './consolidate';
import { decimateIfNeeded } from './decimate';
import { runPlyHygiene, runStlHygiene } from './hygiene';
import { assignScanMaterials } from './materials';
import { orientScan } from './orient';
import { glbUnitScale, inferUnitScale } from './units';

export type IngestStage = LoadProgress['stage'] | 'normalize' | 'decimate' | 'bvh';

export interface IngestProgress {
  stage: IngestStage;
  fraction: number | null;
}

export type IngestProgressCallback = (progress: IngestProgress) => void;

function triangleCountOf(geometry: BufferGeometry): number {
  const index = geometry.getIndex();
  const position = geometry.getAttribute('position');
  const vertCount = index ? index.count : position.count;
  return Math.floor(vertCount / 3);
}

function computeStats(group: Group, hasVertexColors: boolean, hasTextures: boolean): ScanStats {
  let triangles = 0;
  let vertices = 0;
  let meshCount = 0;

  group.traverse((obj) => {
    if (obj instanceof Mesh) {
      triangles += triangleCountOf(obj.geometry);
      vertices += obj.geometry.getAttribute('position').count;
      meshCount++;
    } else if (obj instanceof Points) {
      vertices += obj.geometry.getAttribute('position').count;
      meshCount++;
    }
  });

  const box = new Box3().setFromObject(group);
  const bboxLocal = {
    min: [box.min.x, box.min.y, box.min.z] as [number, number, number],
    max: [box.max.x, box.max.y, box.max.z] as [number, number, number],
  };

  return { triangles, vertices, meshCount, hasVertexColors, hasTextures, bboxLocal };
}

/**
 * Applies the composed normalization ONLY to the root Group's local transform. Exported so
 * `scene/InteractionController.tsx` can re-run it after the calibrate/level tools mutate
 * `ScanNormalization` (recalibration/re-leveling is instant and lossless precisely because
 * normalization is a stored transform, never baked into geometry - see CLAUDE.md invariant #1).
 */
export function applyNormalizationTransform(root: Group, normalization: ScanNormalization): void {
  const upQuat = new Quaternion();
  if (normalization.upCorrection === 'z-to-y') {
    upQuat.setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
  }
  const levelQuat = normalization.levelQuaternion
    ? new Quaternion(...normalization.levelQuaternion)
    : new Quaternion();
  const combined = levelQuat.multiply(upQuat);

  const scale = normalization.unitScale;
  root.quaternion.copy(combined);
  root.scale.setScalar(scale);
  root.position.set(
    -scale * normalization.centerXZ[0],
    -scale * normalization.floorY,
    -scale * normalization.centerXZ[1],
  );
  root.updateMatrix();
}

/** Result of the format-specific consolidate/hygiene branch shared by both pipeline entry points. */
interface ParsedScan {
  group: Group;
  isPointCloud: boolean;
  format: ScanFormat;
}

/**
 * Runs the format-specific consolidate (GLB) / hygiene (PLY/STL) branch. Shared by
 * `ingestScanFile` and `restoreScan` so the two pipelines can't silently diverge on how a raw
 * parsed file becomes a `Group` + point-cloud/format classification.
 */
function parseRawScan(raw: Awaited<ReturnType<typeof loadScanFile>>): ParsedScan {
  if (raw.format === 'glb') {
    return { group: consolidateGlbScene(raw.gltf.scene), isPointCloud: false, format: 'glb' };
  }
  if (raw.format === 'ply') {
    const hygiene = runPlyHygiene(raw.buffers);
    return {
      group: hygiene.group,
      isPointCloud: hygiene.isPointCloud,
      format: hygiene.isPointCloud ? 'ply-points' : 'ply-mesh',
    };
  }
  const hygiene = runStlHygiene(raw.buffers);
  return { group: hygiene.group, isPointCloud: false, format: 'stl' };
}

export async function ingestScanFile(
  file: File,
  onProgress?: IngestProgressCallback,
): Promise<{ scanId: string; info: ScanInfo }> {
  const raw = await loadScanFile(file, (p) => onProgress?.(p));

  onProgress?.({ stage: 'normalize', fraction: null });

  const { group, isPointCloud, format } = parseRawScan(raw);

  const materialResult = assignScanMaterials(group);

  const rawBbox = new Box3().setFromObject(group);
  const rawBboxMaxDim = Math.max(
    rawBbox.max.x - rawBbox.min.x,
    rawBbox.max.y - rawBbox.min.y,
    rawBbox.max.z - rawBbox.min.z,
  );

  const unitResult = format === 'glb' ? glbUnitScale() : inferUnitScale(rawBboxMaxDim);
  const orientResult = orientScan(group, format === 'glb');
  onProgress?.({ stage: 'normalize', fraction: 1 });

  onProgress?.({ stage: 'decimate', fraction: null });
  const decimated = isPointCloud ? false : await decimateIfNeeded(group);
  onProgress?.({ stage: 'decimate', fraction: 1 });

  onProgress?.({ stage: 'bvh', fraction: null });
  let bvhReady = false;
  if (!isPointCloud) {
    buildBoundsTrees(group);
    bvhReady = true;
  } else {
    // Point clouds have no BVH (three-mesh-bvh doesn't support Points); the plan uses GPU ID-pick
    // for point-cloud snapping instead (a scene/ concern). bvhReady is still reported true so the
    // "gates interactivity" invariant doesn't permanently block point-cloud scans - there is
    // simply no BVH-dependent interaction to gate for this render mode.
    bvhReady = true;
  }
  onProgress?.({ stage: 'bvh', fraction: 1 });

  const normalization: ScanNormalization = {
    upCorrection: orientResult.upCorrection,
    unitScale: unitResult.unitScale,
    unitConfidence: unitResult.unitConfidence,
    floorY: orientResult.floorY,
    centerXZ: orientResult.centerXZ,
  };

  // Stats' bboxLocal must reflect raw source-local coordinates (matching floorY/centerXZ's
  // "source-local, pre-transform" contract), so compute it BEFORE the root transform is applied -
  // once applyNormalizationTransform sets the root's position/quaternion/scale, Box3.setFromObject
  // would report world-space (normalized) coordinates instead.
  const stats = computeStats(group, materialResult.hasVertexColors, materialResult.hasTextures);

  applyNormalizationTransform(group, normalization);

  const scanId = registerScan(group);

  const info: ScanInfo = {
    assetId: await sha256Hex(file),
    fileName: file.name,
    format,
    renderMode: materialResult.renderMode,
    ...(materialResult.pointSize !== undefined ? { pointSize: materialResult.pointSize } : {}),
    stats,
    normalization,
    decimated,
    bvhReady,
  };

  return { scanId, info };
}

/**
 * Rebuilds the THREE.Group for a previously-ingested scan from its raw file bytes, WITHOUT
 * recomputing the unit-scale/orient heuristics. Used on boot/autosave-restore, where a valid
 * `ScanInfo` (including `normalization`, which may carry a user calibration/level correction the
 * heuristic alone would not reproduce) is already persisted and only needs its geometry rebuilt.
 *
 * Mirrors `ingestScanFile`'s parse -> materials -> decimate -> bvh -> normalize -> register
 * order via the shared `parseRawScan` helper, but applies the stored `info.normalization`
 * directly instead of deriving a fresh one from `glbUnitScale`/`inferUnitScale`/`orientScan`.
 * Does not recompute `ScanInfo`/stats - the caller reuses the passed-in `info` as-is, paired
 * with the freshly returned `scanId`.
 */
export async function restoreScan(file: File, info: ScanInfo): Promise<{ scanId: string }> {
  const raw = await loadScanFile(file);

  const { group, isPointCloud } = parseRawScan(raw);

  assignScanMaterials(group);

  // Point clouds skip decimation and have no BVH (three-mesh-bvh doesn't support Points),
  // exactly like ingestScanFile.
  if (!isPointCloud) {
    await decimateIfNeeded(group);
    buildBoundsTrees(group);
  }

  applyNormalizationTransform(group, info.normalization);

  const scanId = registerScan(group);

  return { scanId };
}
