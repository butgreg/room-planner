// Module-level scan asset registry. THREE objects never go in the zustand store (invariant #3 in
// CLAUDE.md) - the loaded scan's root Group and its geometries live only here, keyed by scanId.
// The store holds ScanInfo metadata only (assetId, stats, normalization, etc.), never this.

import { nanoid } from 'nanoid';
import type { Group } from 'three';
import { disposeGeometries } from '@/core/dispose';

export interface ScanAsset {
  scanId: string;
  root: Group;
  geometries: ScanAssetGeometry[];
  dispose(): void;
}

interface ScanAssetGeometry {
  meshName: string;
  vertexCount: number;
}

const registry = new Map<string, ScanAsset>();

/**
 * Registers a fully-ingested scan root Group under a fresh scanId and returns that id. The caller
 * (pipeline/ingest.ts) has already applied the normalization transform to `root` and built
 * materials/BVH; this function only takes ownership for later lookup and disposal.
 */
export function registerScan(root: Group): string {
  const scanId = nanoid();

  const geometries: ScanAssetGeometry[] = [];
  root.traverse((obj) => {
    const geometry = (
      obj as unknown as { geometry?: { attributes: { position?: { count: number } } } }
    ).geometry;
    if (geometry?.attributes.position) {
      geometries.push({ meshName: obj.name, vertexCount: geometry.attributes.position.count });
    }
  });

  const asset: ScanAsset = {
    scanId,
    root,
    geometries,
    dispose(): void {
      disposeGeometries(root);
      registry.delete(scanId);
    },
  };

  registry.set(scanId, asset);
  return scanId;
}

export function getScanAsset(scanId: string): ScanAsset | undefined {
  return registry.get(scanId);
}

/** Disposes and unregisters a scan by id. No-op if the id is unknown (already disposed). */
export function disposeScan(scanId: string): void {
  registry.get(scanId)?.dispose();
}

/** Disposes every currently-registered scan. Intended for hard resets / test teardown. */
export function disposeAllScans(): void {
  for (const asset of registry.values()) {
    asset.dispose();
  }
}
