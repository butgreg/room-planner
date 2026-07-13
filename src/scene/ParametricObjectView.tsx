// Renders a `kind: 'parametric'` placed object by calling
// `getParametricDef(object.typeId)?.generate(object.params)` and mounting the resulting Group as
// a `<primitive>`. Regeneration is memoized on `params`'s reference (store commands always hand
// back a fresh `params` object on a real edit and reuse the existing reference otherwise - see
// `state/commands.ts`'s `patchEntityMap` - so `useMemo`'s default reference-equality dep check
// already gives the plan's "memoize regeneration on params reference" for free).
//
// Disposal (CLAUDE.md invariant #6, the highest-risk part of this component): every time `group`
// changes - on a param edit (new geometry replaces old) or on unmount (object deleted/kind
// changed) - the PREVIOUS group's highlight clone is reverted and its geometries are disposed
// through `core/dispose.ts`'s chokepoint, via the effect's cleanup function. This is the standard
// React effect-cleanup pattern (not manual prev-ref bookkeeping): the cleanup closes over the
// exact `group` that effect's setup mounted, so it always disposes precisely the group being
// replaced, never the new one. `parametric/materials.ts`'s shared materials are never touched by
// this disposal - only the mesh-owned selection-highlight clone (`selectionHighlight.ts`) and the
// generated geometries.

import { useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import type { Group } from 'three';
import { disposeGeometries } from '@/core/dispose';
import type { ParametricObject } from '@/core/types';
import { getParametricDef } from '@/parametric/registry';
import { clearSelectionHighlight, setSelectionHighlight } from './selectionHighlight';

export function ParametricObjectView({
  object,
  selected,
}: {
  object: ParametricObject;
  selected: boolean;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const def = getParametricDef(object.typeId);

  const group = useMemo<Group | null>(
    () => (def ? def.generate(object.params) : null),
    [def, object.params],
  );

  // Disposes exactly the `group` this effect's setup ran with, whenever it's about to be replaced
  // (dep change) or discarded for good (unmount) - see the module doc above.
  useEffect(() => {
    invalidate();
    return () => {
      if (!group) return;
      clearSelectionHighlight(group);
      disposeGeometries(group);
    };
  }, [group, invalidate]);

  // Re-applies (or removes) the selection tint whenever the selection state changes, AND whenever
  // `group` itself changes - a param-driven regenerate produces brand-new meshes with no highlight
  // of their own, so a selected object that's mid-ParamForm-edit must re-tint its fresh geometry.
  useEffect(() => {
    if (!group) return;
    setSelectionHighlight(group, selected);
    invalidate();
  }, [group, selected, invalidate]);

  if (!def || !group) return null;
  return <primitive object={group} />;
}
