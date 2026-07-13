// Renderless r3f component - applies `prefs.clipping` (P6 clipping tool, see `state/store.ts`'s
// `ClippingPrefs`) as a single GLOBAL `THREE.Plane` on the renderer's `clippingPlanes`, so it
// clips everything in the scene uniformly (the scan, in any `RenderMode`, plus placed objects and
// measurement lines alike) with no per-material wiring needed anywhere else: `WebGLClipping.js`
// applies `renderer.clippingPlanes` unconditionally to every material it renders, regardless of
// that material's own `clippingPlanes`/`clipping` flags (those only gate *additional*, per-
// material "local" clipping planes behind `renderer.localClippingEnabled`, which this app doesn't
// use/need). `scan/pipeline/materials.ts`'s scan materials therefore need no changes for this.
// Renders nothing; every `prefs.clipping` change nudges the demand-frameloop renderer via
// `invalidate()`.

import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { Plane, Vector3 } from 'three';
import type { ScanInfo } from '@/core/types';
import { type ClippingPrefs, useStore } from '@/state/store';

/** Vertical offset (meters) below the estimated/assumed ceiling height the "cut ceiling" preset
 * clips at, so the ceiling surface itself (which sits almost exactly at the estimate) is reliably
 * removed rather than left as a paper-thin sliver right at the clip boundary. */
const CEILING_CUT_MARGIN_M = 0.1;

/** Used when a scan's ceiling height can't be derived (no scan loaded, or the derived estimate
 * isn't plausible - see `estimateCeilingHeight`). A typical interior ceiling height. */
const DEFAULT_CEILING_HEIGHT_M = 2.2;

/** Sanity bounds for a derived ceiling height estimate - outside this range the scan's overall
 * bbox likely isn't "one room with a ceiling" (a partial scan, a very tall space, etc.), so it
 * isn't trustworthy enough to act on and `DEFAULT_CEILING_HEIGHT_M` is used instead. */
const MIN_PLAUSIBLE_CEILING_M = 1.5;
const MAX_PLAUSIBLE_CEILING_M = 6;

/**
 * Best-effort ceiling height estimate (meters, world space) from a `ScanInfo` alone - no scan
 * detection pass exists yet (`interaction/machines/place.ts` notes the same gap), so this reuses
 * data the pipeline already computed rather than re-deriving anything: `stats.bboxLocal` is
 * captured in raw source-local coordinates, in the frame AFTER up-axis correction but BEFORE
 * `unitScale`/floor-centering (see `scan/pipeline/orient.ts`'s header comment and `ingest.ts`'s
 * `computeStats` call site) - the same frame `normalization.floorY` is expressed in - so
 * `(bboxMax_alongUpAxis - floorY) * unitScale` recovers the room's overall world-space height.
 * That is the room's bbox height, not a real ceiling detector, so it is clamped to a plausible
 * range and rejected (falls back to the default) outside it.
 */
function estimateCeilingHeight(scan: ScanInfo | null): number {
  if (!scan) return DEFAULT_CEILING_HEIGHT_M;
  const upAxisIndex = scan.normalization.upCorrection === 'z-to-y' ? 2 : 1;
  const bboxMax = scan.stats.bboxLocal.max[upAxisIndex];
  const height = (bboxMax - scan.normalization.floorY) * scan.normalization.unitScale;
  if (
    !Number.isFinite(height) ||
    height < MIN_PLAUSIBLE_CEILING_M ||
    height > MAX_PLAUSIBLE_CEILING_M
  ) {
    return DEFAULT_CEILING_HEIGHT_M;
  }
  return height;
}

/**
 * Builds the "cut ceiling" convenience preset (plan's Camera section) - a plain data function a
 * later UI control (`ui/`, not this session's scope) can call to populate `prefs.clipping` with
 * one click via `useStore.getState().setClipping(cutCeilingPreset(doc.scan))`.
 */
export function cutCeilingPreset(scan: ScanInfo | null): ClippingPrefs {
  const height = estimateCeilingHeight(scan);
  return { axis: 'y', position: height - CEILING_CUT_MARGIN_M, enabled: true };
}

/** Everything beyond `clipping.position` along `clipping.axis`, on the positive side, is clipped
 * away - see `ClippingPrefs`'s doc comment in `state/store.ts`. */
function planeFor(clipping: ClippingPrefs): Plane {
  const normal = new Vector3(
    clipping.axis === 'x' ? -1 : 0,
    clipping.axis === 'y' ? -1 : 0,
    clipping.axis === 'z' ? -1 : 0,
  );
  return new Plane(normal, clipping.position);
}

export function ClippingTool() {
  const clipping = useStore((s) => s.prefs.clipping);
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    gl.clippingPlanes = clipping?.enabled ? [planeFor(clipping)] : [];
    invalidate();
    // Cleanup covers both "clipping changed" (about to reapply next render, effect body below
    // runs synchronously right after) and unmount (defensive - `SceneRoot` mounts this component
    // for the app's lifetime today, but a future conditional mount must not leave a stale global
    // clip applied to the renderer after this component is gone).
    return () => {
      gl.clippingPlanes = [];
    };
  }, [clipping, gl, invalidate]);

  return null;
}
