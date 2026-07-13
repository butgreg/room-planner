import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import { registerRenderer } from '@/app/testHook';
import { initKtx2Support } from '@/scan/loaders/gltf';
import { SceneRoot } from '@/scene/SceneRoot';

/**
 * True when the page was loaded with `?e2e=1`. This flag may only alter rendering/timing
 * (dpr, CameraControls damping) - never measurement, snapping, placement, or persistence logic.
 */
export function isE2eMode(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('e2e') === '1';
}

export function Viewport() {
  const e2e = isE2eMode();

  return (
    <Canvas
      className="absolute inset-0"
      frameloop="demand"
      dpr={e2e ? 1 : [1, 2]}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      camera={{ position: [4, 3, 4], fov: 50, near: 0.01, far: 1000 }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.NeutralToneMapping;
        registerRenderer(gl);
        // scan/loaders/gltf.ts's KTX2Loader needs a live renderer to detect GPU texture-format
        // support before it can decode any KTX2/Basis-compressed texture - this is the one place
        // that renderer exists (a real bug found in review: this was never called anywhere,
        // silently leaving any KTX2-textured scan GLB blank/untextured with no error).
        initKtx2Support(gl);
      }}
    >
      <SceneRoot />
    </Canvas>
  );
}
