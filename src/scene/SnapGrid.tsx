import { Grid } from '@react-three/drei';
import { useStore } from '@/state/store';

export function SnapGrid() {
  const visible = useStore((s) => s.prefs.gridVisible);

  if (!visible) return null;

  return (
    <Grid
      position={[0, 0, 0]}
      args={[20, 20]}
      cellSize={0.1}
      cellThickness={0.5}
      cellColor="#26292e"
      sectionSize={1}
      sectionThickness={1}
      sectionColor="#3a3f47"
      fadeDistance={20}
      fadeStrength={1}
      infiniteGrid
    />
  );
}
