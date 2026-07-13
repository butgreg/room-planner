// Placeholder for `kind: 'asset'` placed objects until the curated/uploaded asset library (P5)
// exists - a labeled box sized from the object's cached `dims`, per this phase's brief: "don't
// error, render a labeled placeholder box". Furniture (real or placeholder) is lit normally, not
// scan-unlit (see CLAUDE.md's material policy: only scan geometry is unlit), so this uses its own
// exclusively-owned `MeshStandardMaterial` - never `parametric/materials.ts`'s shared cache, since
// nothing else ever references a placeholder's box - which lets `selectionHighlight.ts`'s
// clone-swap technique apply identically to `ParametricObjectView`'s meshes.
//
// Disposal: this component manually constructs its Mesh (geometry + an exclusive material) rather
// than using JSX-declarative `<boxGeometry>`/`<meshStandardMaterial>`, specifically so its
// lifecycle exactly matches `ParametricObjectView.tsx`'s pattern (dispose the previous mesh's
// geometry via `core/dispose.ts` whenever `dims` changes or the component unmounts) - and because
// its material, unlike JSX-declarative materials that r3f auto-disposes, is intentionally NOT
// auto-managed: `core/dispose.ts` never disposes materials, so the exclusive material here is
// disposed directly, once, right alongside the geometry.

import { Html } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { BoxGeometry, Mesh, MeshStandardMaterial } from 'three';
import { disposeGeometries } from '@/core/dispose';
import type { AssetObject, Dims } from '@/core/types';
import { clearSelectionHighlight, setSelectionHighlight } from './selectionHighlight';

const PLACEHOLDER_COLOR = 0x6b7078;

function buildPlaceholderMesh(dims: Dims): Mesh<BoxGeometry, MeshStandardMaterial> {
  const geometry = new BoxGeometry(dims.width, dims.height, dims.depth);
  geometry.translate(0, dims.height / 2, 0);
  const material = new MeshStandardMaterial({ color: PLACEHOLDER_COLOR, roughness: 0.85 });
  return new Mesh(geometry, material);
}

export function AssetPlaceholder({ object, selected }: { object: AssetObject; selected: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  const mesh = useMemo(() => buildPlaceholderMesh(object.dims), [object.dims]);

  useEffect(() => {
    invalidate();
    return () => {
      clearSelectionHighlight(mesh);
      disposeGeometries(mesh);
      // `mesh.material` is exclusively owned (never shared/cached) - unlike
      // `parametric/materials.ts`'s singletons, it's this component's job, not
      // `core/dispose.ts`'s, to dispose it (that chokepoint deliberately never disposes materials).
      mesh.material.dispose();
      invalidate();
    };
  }, [mesh, invalidate]);

  useEffect(() => {
    setSelectionHighlight(mesh, selected);
    invalidate();
  }, [mesh, selected, invalidate]);

  return (
    <group>
      <primitive object={mesh} />
      <Html
        position={[0, object.dims.height + 0.06, 0]}
        center
        distanceFactor={8}
        style={{ pointerEvents: 'none' }}
      >
        <div className="pointer-events-none whitespace-nowrap rounded-control border border-border bg-panel px-1.5 py-0.5 text-[11px] text-text-secondary">
          {object.name}
        </div>
      </Html>
    </group>
  );
}
