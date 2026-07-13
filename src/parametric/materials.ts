// Shared, cached PBR material palette for placed parametric objects (CLAUDE.md invariant #6).
// Each material below is a module-level singleton constructed exactly once and reused by every
// generator call across every def - generators must create fresh GEOMETRIES only and must never
// call `new MeshStandardMaterial(...)` themselves. None of these are ever disposed; core/dispose.ts
// only tears down geometries and per-mesh-owned textures.
//
// Unlike scan/pipeline/materials.ts (scan surfaces are unlit because LiDAR textures already bake
// in lighting), placed furniture is synthetic geometry lit normally by the scene's lights, so
// standard PBR (`MeshStandardMaterial`) is correct here.

import { MeshStandardMaterial } from 'three';

export const oak = new MeshStandardMaterial({
  color: 0xc9a06a,
  roughness: 0.75,
  metalness: 0.0,
});

export const walnut = new MeshStandardMaterial({
  color: 0x4a3327,
  roughness: 0.65,
  metalness: 0.0,
});

export const whiteLaminate = new MeshStandardMaterial({
  color: 0xf2f1ec,
  roughness: 0.35,
  metalness: 0.0,
});

export const applianceSteel = new MeshStandardMaterial({
  color: 0xb8bcc0,
  roughness: 0.4,
  metalness: 0.85,
});

/** Keyed lookup for enum `material` params - keep in sync with each def's material enum options. */
export const woodMaterials = {
  oak,
  walnut,
  whiteLaminate,
} as const;

export type WoodMaterialId = keyof typeof woodMaterials;
