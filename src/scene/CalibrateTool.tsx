// Live in-progress visuals for the calibrate tool: markers for the picked reference points
// (`calibratePoints`, 0-2 of them before the known-distance prompt resolves), a rubber-band line
// from the first point to the live cursor while awaiting the second, and a cursor dot. Same
// imperative-read pattern as `MeasureCursor.tsx` - see that file's header comment for the 60fps
// discipline rationale; this component never copies `state/transient.ts` values into React state.

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type { Mesh, Line as ThreeLine } from 'three';
import { BufferGeometry, Float32BufferAttribute } from 'three';
import { transientStore } from '@/state/transient';
import { ACCENT_COLOR, CURSOR_DOT_RADIUS, MARKER_RADIUS } from './toolVisuals';

export function CalibrateTool() {
  const markerARef = useRef<Mesh>(null);
  const markerBRef = useRef<Mesh>(null);
  const cursorRef = useRef<Mesh>(null);
  const rubberBandRef = useRef<ThreeLine>(null);

  const rubberBandGeometry = useMemo(() => {
    const geom = new BufferGeometry();
    geom.setAttribute('position', new Float32BufferAttribute(new Float32Array(6), 3));
    return geom;
  }, []);

  // See MeasureCursor.tsx's identical effect for the full rationale: `<primitive
  // attach="geometry">` is never auto-disposed by r3f, so this exclusively-owned geometry must be
  // disposed here directly when the tool switches away and this component unmounts - otherwise
  // every calibrate-tool visit leaks one `BufferGeometry`.
  useEffect(() => () => rubberBandGeometry.dispose(), [rubberBandGeometry]);

  useFrame(() => {
    const { calibrateCursor, calibratePoints, calibrateRubberBandEnd } = transientStore.getState();
    const pointA = calibratePoints[0] ?? null;
    const pointB = calibratePoints[1] ?? null;

    if (markerARef.current) {
      markerARef.current.visible = pointA !== null;
      if (pointA) markerARef.current.position.set(...pointA);
    }

    if (markerBRef.current) {
      markerBRef.current.visible = pointB !== null;
      if (pointB) markerBRef.current.position.set(...pointB);
    }

    if (cursorRef.current) {
      cursorRef.current.visible = calibrateCursor !== null;
      if (calibrateCursor) cursorRef.current.position.set(...calibrateCursor.point);
    }

    if (rubberBandRef.current) {
      // Only meaningful once the first point is picked and before the second commits it.
      const showRubberBand = pointA !== null && pointB === null && calibrateRubberBandEnd !== null;
      rubberBandRef.current.visible = showRubberBand;
      if (showRubberBand && pointA && calibrateRubberBandEnd) {
        const position = rubberBandGeometry.attributes.position as Float32BufferAttribute;
        position.setXYZ(0, ...pointA);
        position.setXYZ(1, ...calibrateRubberBandEnd);
        position.needsUpdate = true;
        rubberBandGeometry.computeBoundingSphere();
      }
    }
  });

  return (
    <group>
      <mesh ref={markerARef} visible={false} frustumCulled={false}>
        <sphereGeometry args={[MARKER_RADIUS, 16, 16]} />
        <meshBasicMaterial color={ACCENT_COLOR} depthTest={false} />
      </mesh>
      <mesh ref={markerBRef} visible={false} frustumCulled={false}>
        <sphereGeometry args={[MARKER_RADIUS, 16, 16]} />
        <meshBasicMaterial color={ACCENT_COLOR} depthTest={false} />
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
