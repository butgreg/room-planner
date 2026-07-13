// Bottom-left floating hint chip (plan: "contextual keys driven by the interaction state
// machine... e.g. `Click: place point · Esc: cancel`"). Purely derived state: a lookup keyed on
// `tool.activeTool` plus cheap transient sub-state reads (armed placement, in-progress
// measure/calibrate/level points) - no new interaction-layer work, this never drives any
// machine, only reads what they've already written to `transientStore`/`selection`. Same
// translucent-panel visual language as the rest of the chrome (see `TopBar.tsx`/`Inspector.tsx`'s
// `Section` for the shared token usage).

import { useStore as useVanillaStore } from 'zustand';
import { useStore } from '@/state/store';
import { transientStore } from '@/state/transient';

function useHintText(): string {
  const activeTool = useStore((s) => s.tool.activeTool);
  const selectedId = useStore((s) => s.selection.selectedId);
  const pendingPlacement = useVanillaStore(transientStore, (s) => s.pendingPlacement);
  const measureGhostA = useVanillaStore(transientStore, (s) => s.measureGhostA);
  const calibratePoints = useVanillaStore(transientStore, (s) => s.calibratePoints);
  const levelPoints = useVanillaStore(transientStore, (s) => s.levelPoints);

  switch (activeTool) {
    case 'select':
      return selectedId
        ? 'Click: select · Del: delete · Ctrl+D: duplicate · Esc: deselect'
        : 'Click: select an object';
    case 'measure':
      return measureGhostA
        ? 'Click: place second point · Esc: cancel'
        : 'Click: place point · Esc: cancel';
    case 'calibrate':
      return calibratePoints.length > 0
        ? 'Click: place second point · Esc: cancel'
        : 'Click: place point · Esc: cancel';
    case 'level':
      return levelPoints.length > 0
        ? 'Click: place next point · Esc: cancel'
        : 'Click: place point on the floor · Esc: cancel';
    case 'place':
      return pendingPlacement
        ? 'Click: drop · Shift+click: place another · Esc: cancel'
        : 'Pick something from the catalog';
    default: {
      const exhaustive: never = activeTool;
      return exhaustive;
    }
  }
}

export function HintBar() {
  const text = useHintText();

  return (
    <div
      className="pointer-events-none absolute bottom-3 left-3 z-20 rounded-panel border border-border bg-panel px-2.5 py-1.5 text-[11px] text-text-secondary"
      style={{ backdropFilter: 'blur(8px)' }}
      data-testid="hint-bar"
    >
      {text}
    </div>
  );
}
