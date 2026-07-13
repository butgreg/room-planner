import { CalibrateTool } from '@/scene/CalibrateTool';
import { CameraRig } from '@/scene/CameraRig';
import { ClippingTool } from '@/scene/ClippingTool';
import { InteractionController } from '@/scene/InteractionController';
import { LevelTool } from '@/scene/LevelTool';
import { Lights } from '@/scene/Lights';
import { MeasureCursor } from '@/scene/MeasureCursor';
import { MeasurementLayer } from '@/scene/MeasurementLayer';
import { PlacedObjects } from '@/scene/PlacedObjects';
import { PlacementGhost } from '@/scene/PlacementGhost';
import { ScanObject } from '@/scene/ScanObject';
import { SnapGrid } from '@/scene/SnapGrid';
import { useStore } from '@/state/store';

export function SceneRoot() {
  // Low-frequency read (only changes when the user switches tools) - each live-cursor overlay
  // mounts only while its own tool is active, per CLAUDE.md's purity/60fps discipline: mounting
  // is what owns their transient-store subscriptions and per-instance geometry, so switching
  // tools away cleanly unmounts (and disposes) the previous tool's overlay.
  const activeTool = useStore((s) => s.tool.activeTool);

  return (
    <>
      <CameraRig />
      <ClippingTool />
      <Lights />
      <SnapGrid />
      <ScanObject />
      <MeasurementLayer />
      <PlacedObjects />
      {activeTool === 'measure' && <MeasureCursor />}
      {activeTool === 'calibrate' && <CalibrateTool />}
      {activeTool === 'level' && <LevelTool />}
      {activeTool === 'place' && <PlacementGhost />}
      <InteractionController />
    </>
  );
}
