// Minimal, composable BufferGeometry helpers for parametric generators. These are NOT a CSG
// system - generators compose multiple separate box/panel meshes into a THREE.Group (per
// CLAUDE.md invariant #6 / the plan's "one furniture type = one file" generator convention),
// never merged geometry.

import { BoxGeometry } from 'three';

/**
 * A box of the given width (x) / depth (z) / height (y), translated so its position matches
 * `center` (default origin). Geometry-space translation is baked in via `translate()` so callers
 * can drop the resulting geometry straight into a Mesh at identity transform.
 */
export function box(
  width: number,
  depth: number,
  height: number,
  center: [number, number, number] = [0, 0, 0],
): BoxGeometry {
  // three.js BoxGeometry's constructor order is (width, height, depth) mapping to (x, y, z);
  // our app convention takes (width, depth, height) to match Dims - reorder here so callers
  // never have to think about the axis remap.
  const geometry = new BoxGeometry(width, height, depth);
  geometry.translate(center[0], center[1], center[2]);
  return geometry;
}

/**
 * A thin flat box - convenience wrapper around `box()` for backs/shelves/face-frame strips,
 * where one dimension (thickness) is much smaller than the other two.
 */
export function panel(
  width: number,
  depth: number,
  thickness: number,
  center: [number, number, number] = [0, 0, 0],
): BoxGeometry {
  return box(width, depth, thickness, center);
}
