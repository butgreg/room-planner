// Shared dims-vs-dims tolerance comparison. Two independent call sites need the exact same 2%
// math and must never drift apart: `scripts/check-manifest.ts` (P5 verify-gate: asserts every
// curated GLB's real bounding box stays within 2% of its manifest-recorded `dims`) and
// `persistence/exportImport.ts` (P6 `.shelves` import: decides whether a placed object's cached
// `dims` still match a curated library entry closely enough to trust the locally bundled model
// instead of falling back to the archive's embedded blob - see that module's header comment).
//
// `check-manifest.ts` runs under `tsx` (plain Node, not bundled - only its `manifest.ts` import
// goes through the esbuild `?url`-stub shim documented in that file) so a normal runtime import
// of this module works there exactly as it does in the Vite-built app.

import type { Dims } from './types';

export const DIMS_AXES: ReadonlyArray<keyof Dims> = ['width', 'depth', 'height'];

/** Fractional drift of `actual` from `expected` (0 = identical; 1 = 100% off). `Infinity` when
 * `expected` is zero and `actual` isn't (avoids a division by zero silently reading as "equal"). */
export function percentDrift(expected: number, actual: number): number {
  if (expected === 0) return actual === 0 ? 0 : Number.POSITIVE_INFINITY;
  return Math.abs(actual - expected) / Math.abs(expected);
}

/** True iff every axis of `a` and `b` is within `tolerance` (a fraction, e.g. `0.02` for 2%) of
 * each other. */
export function dimsWithinTolerance(a: Dims, b: Dims, tolerance: number): boolean {
  return DIMS_AXES.every((axis) => percentDrift(a[axis], b[axis]) <= tolerance);
}
