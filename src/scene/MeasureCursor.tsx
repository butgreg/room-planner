// Live in-progress visuals for the measure tool: the ghost point at `measureGhostA` (once the
// first point is picked), a rubber-band line from it to the live raycast-snapped cursor, and a
// small dot at the cursor hit itself. Values come from `state/transient.ts`, written on every
// pointermove by `scene/InteractionController.tsx` - per CLAUDE.md's 60fps discipline invariant,
// this component NEVER copies those into React state (that would re-render every pointermove).
// Instead it reads the vanilla store imperatively inside `useFrame` (which, under this canvas's
// `frameloop="demand"`, only actually runs on frames someone already called `invalidate()` for -
// namely the controller's own dispatch calls) and mutates the same three Object3Ds/BufferGeometry
// every frame, with zero per-frame allocations.

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type { Mesh, Line as ThreeLine } from 'three';
import { BufferGeometry, Float32BufferAttribute } from 'three';
import { transientStore } from '@/state/transient';
import { ACCENT_COLOR, CURSOR_DOT_RADIUS, MARKER_RADIUS } from './toolVisuals';

export function MeasureCursor() {
  const ghostRef = useRef<Mesh>(null);
  const cursorRef = useRef<Mesh>(null);
  const rubberBandRef = useRef<ThreeLine>(null);

  // Allocated once; positions are overwritten in place every frame instead of the geometry being
  // recreated, so this never allocates on the hot path.
  const rubberBandGeometry = useMemo(() => {
    const geom = new BufferGeometry();
    geom.setAttribute('position', new Float32BufferAttribute(new Float32Array(6), 3));
    return geom;
  }, []);

  // Mounted via `<primitive attach="geometry">` (required here, since the technique above
  // mutates the buffer in place across frames rather than recreating it) - r3f deliberately never
  // auto-disposes `<primitive>`-attached objects ("their state may be kept outside of React"), so
  // this exclusively-owned geometry (never shared/cached) must be disposed here directly, exactly
  // once, when the tool switches away and this component unmounts (`scene/SceneRoot.tsx` mounts it
  // only while `activeTool === 'measure'`) - otherwise every measure-tool visit leaks one
  // `BufferGeometry` (a real, confirmed bug: `gl.info.memory.geometries` grows unboundedly across
  // repeated tool switches and never returns to baseline, violating CLAUDE.md's disposal
  // chokepoint invariant).
  useEffect(() => () => rubberBandGeometry.dispose(), [rubberBandGeometry]);

  useFrame(() => {
    const { measureCursor, measureGhostA, measureRubberBandEnd } = transientStore.getState();

    if (ghostRef.current) {
      ghostRef.current.visible = measureGhostA !== null;
      if (measureGhostA) ghostRef.current.position.set(...measureGhostA);
    }

    if (cursorRef.current) {
      cursorRef.current.visible = measureCursor !== null;
      if (measureCursor) cursorRef.current.position.set(...measureCursor.point);
    }

    if (rubberBandRef.current) {
      const showRubberBand = measureGhostA !== null && measureRubberBandEnd !== null;
      rubberBandRef.current.visible = showRubberBand;
      if (showRubberBand && measureGhostA && measureRubberBandEnd) {
        const position = rubberBandGeometry.attributes.position as Float32BufferAttribute;
        position.setXYZ(0, ...measureGhostA);
        position.setXYZ(1, ...measureRubberBandEnd);
        position.needsUpdate = true;
        rubberBandGeometry.computeBoundingSphere();
      }
    }
  });

  return (
    <group>
      <mesh ref={ghostRef} visible={false} frustumCulled={false}>
        <sphereGeometry args={[MARKER_RADIUS, 16, 16]} />
        <meshBasicMaterial color={ACCENT_COLOR} depthTest={false} transparent opacity={0.9} />
      </mesh>
      <mesh ref={cursorRef} visible={false} frustumCulled={false}>
        <sphereGeometry args={[CURSOR_DOT_RADIUS, 16, 16]} />
        <meshBasicMaterial color={ACCENT_COLOR} depthTest={false} transparent opacity={0.7} />
      </mesh>
      <threeLine ref={rubberBandRef} visible={false} frustumCulled={false}>
        <primitive object={rubberBandGeometry} attach="geometry" />
        <lineBasicMaterial color={ACCENT_COLOR} depthTest={false} transparent opacity={0.8} />
      </threeLine>
    </group>
  );
}
