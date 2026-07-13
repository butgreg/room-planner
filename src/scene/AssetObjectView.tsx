// Real rendering for `kind: 'asset'` placed objects (curated library items and user uploads),
// replacing the P4-era unconditional `AssetPlaceholder`. Acquires a live clone of the asset's
// cached template from `library/assets.ts`'s refcounted registry on mount, releases it on unmount
// (and whenever `object.assetRef` changes - defensive; placed objects never actually mutate their
// ref in practice), and falls back to the unchanged `AssetPlaceholder` both while the acquire is
// pending and if it ever fails (unknown curated id, missing idb blob, parse error) - per the
// plan's "missing asset degrades to a labeled placeholder box, never breaks" philosophy.
//
// Selection highlight: `setSelectionHighlight`/`clearSelectionHighlight` already traverse every
// descendant Mesh of whatever root they're given (see selectionHighlight.ts), so applying them to
// the whole resolved Group covers every mesh in a multi-mesh GLB, not just one.

import { Html } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import type { Group } from 'three';
import type { AssetObject } from '@/core/types';
import { acquireAsset, releaseAsset } from '@/library/assets';
import { AssetPlaceholder } from './AssetPlaceholder';
import { clearSelectionHighlight, setSelectionHighlight } from './selectionHighlight';

export function AssetObjectView({ object, selected }: { object: AssetObject; selected: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  const [group, setGroup] = useState<Group | null>(null);
  const assetRef = object.assetRef;

  useEffect(() => {
    let cancelled = false;
    let acquired: Group | null = null;
    setGroup(null);

    acquireAsset(assetRef)
      .then((resolved) => {
        if (cancelled) {
          // Unmounted (or assetRef changed) before the acquire settled - release immediately
          // rather than holding a clone nothing will ever render.
          releaseAsset(assetRef);
          return;
        }
        acquired = resolved;
        setGroup(resolved);
        invalidate();
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          console.error('AssetObjectView: failed to resolve asset', assetRef, err);
        }
      });

    return () => {
      cancelled = true;
      if (acquired) {
        clearSelectionHighlight(acquired);
        releaseAsset(assetRef);
        invalidate();
      }
    };
  }, [assetRef, invalidate]);

  useEffect(() => {
    if (!group) return;
    setSelectionHighlight(group, selected);
    invalidate();
  }, [group, selected, invalidate]);

  if (!group) {
    // Loading, or resolution failed - either way, the labeled placeholder box is the correct
    // fallback (brief loading flicker is acceptable; a permanently-missing asset degrades
    // gracefully rather than rendering nothing).
    return <AssetPlaceholder object={object} selected={selected} />;
  }

  return (
    <group>
      <primitive object={group} />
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
