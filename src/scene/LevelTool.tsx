// Live in-progress visuals for the level tool: markers for the up-to-3 picked floor points
// (`levelPoints`) plus a cursor dot at the live raycast-snapped hit. `interaction/machines/
// level.ts` only ever emits `cursor`/`points` effects (no rubber-band - a 3-point plane pick has
// no useful 2-point preview), so there's no line to draw here, just markers. Same imperative-read
// pattern as `MeasureCursor.tsx`/`CalibrateTool.tsx` - see `MeasureCursor.tsx`'s header comment
// for the 60fps discipline rationale.

import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type { Mesh } from 'three';
import { transientStore } from '@/state/transient';
import { ACCENT_COLOR, CURSOR_DOT_RADIUS, MARKER_RADIUS } from './toolVisuals';

const MAX_LEVEL_POINTS = 3;

export function LevelTool() {
  const markerRef0 = useRef<Mesh>(null);
  const markerRef1 = useRef<Mesh>(null);
  const markerRef2 = useRef<Mesh>(null);
  const markerRefs = [markerRef0, markerRef1, markerRef2] as const;
  const cursorRef = useRef<Mesh>(null);

  useFrame(() => {
    const { levelCursor, levelPoints } = transientStore.getState();

    for (let i = 0; i < MAX_LEVEL_POINTS; i++) {
      const marker = markerRefs[i]?.current;
      if (!marker) continue;
      const point = levelPoints[i] ?? null;
      marker.visible = point !== null;
      if (point) marker.position.set(...point);
    }

    if (cursorRef.current) {
      cursorRef.current.visible = levelCursor !== null;
      if (levelCursor) cursorRef.current.position.set(...levelCursor.point);
    }
  });

  return (
    <group>
      {markerRefs.map((ref, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed-size (3) marker pool, never reordered
        <mesh key={i} ref={ref} visible={false} frustumCulled={false}>
          <sphereGeometry args={[MARKER_RADIUS, 16, 16]} />
          <meshBasicMaterial color={ACCENT_COLOR} depthTest={false} />
        </mesh>
      ))}
      <mesh ref={cursorRef} visible={false} frustumCulled={false}>
        <sphereGeometry args={[CURSOR_DOT_RADIUS, 16, 16]} />
        <meshBasicMaterial color={ACCENT_COLOR} depthTest={false} transparent opacity={0.7} />
      </mesh>
    </group>
  );
}
