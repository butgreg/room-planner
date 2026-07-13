// Left rail, 48px, icon-only, per the plan's visual language. P3 added the `Add` slot (opens the
// catalog drawer - `ui/CatalogDrawer.tsx`); P6 adds the bottom-of-rail scan x-ray toggle (`T`,
// only meaningful/shown once a scan is loaded) and help (`?`, opens `ui/ShortcutOverlay.tsx`)
// slots the plan calls for.

import { Compass, Crosshair, HelpCircle, MousePointer2, Plus, Ruler, Scan } from 'lucide-react';
import type { ToolMode } from '@/state/store';
import { useStore } from '@/state/store';

const TOOLS: { mode: ToolMode; label: string; icon: typeof MousePointer2 }[] = [
  { mode: 'select', label: 'Select (V)', icon: MousePointer2 },
  { mode: 'measure', label: 'Measure (M)', icon: Ruler },
  { mode: 'calibrate', label: 'Calibrate', icon: Crosshair },
  { mode: 'level', label: 'Level', icon: Compass },
];

export function ToolRail({
  catalogOpen,
  onToggleCatalog,
}: {
  catalogOpen: boolean;
  onToggleCatalog: () => void;
}) {
  const activeTool = useStore((s) => s.tool.activeTool);
  const setActiveTool = useStore((s) => s.setActiveTool);
  const xray = useStore((s) => s.prefs.xray);
  const setXray = useStore((s) => s.setXray);
  const setShortcutOverlayOpen = useStore((s) => s.setShortcutOverlayOpen);

  return (
    <nav
      // z-[21], not z-20: CatalogDrawer is also z-20 and renders later in the DOM, so at equal
      // z-index it wins ties and paints over the rail's 48px column even while closed - its
      // translate-x-full box (280px wide, shifted left by its own width) still geometrically
      // overlaps x=[0,48] on screen, just off-canvas to the left. Without this, closing the
      // drawer (including the auto-collapse-after-drop path) leaves the rail visually blanked
      // out with only the drawer's close button showing through. See UX review notes.
      className="absolute inset-y-0 left-0 top-11 z-[21] flex w-12 flex-col items-center gap-1 border-r border-border bg-panel py-2"
      style={{ backdropFilter: 'blur(8px)' }}
      data-testid="tool-rail"
      aria-label="Tools"
    >
      {TOOLS.map(({ mode, label, icon: Icon }) => {
        const isActive = activeTool === mode;
        return (
          <button
            key={mode}
            type="button"
            className={`flex h-8 w-8 items-center justify-center rounded-control transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
              isActive
                ? 'bg-accent text-white'
                : 'text-text-secondary hover:bg-white/5 hover:text-text'
            }`}
            aria-pressed={isActive}
            title={label}
            data-testid={`tool-${mode}`}
            onClick={() => setActiveTool(mode)}
          >
            <Icon size={16} strokeWidth={1.5} />
          </button>
        );
      })}
      <div className="my-1 h-px w-6 bg-border" />
      <button
        type="button"
        className={`flex h-8 w-8 items-center justify-center rounded-control transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
          catalogOpen || activeTool === 'place'
            ? 'bg-accent text-white'
            : 'text-text-secondary hover:bg-white/5 hover:text-text'
        }`}
        aria-pressed={catalogOpen}
        title="Add furniture (A)"
        data-testid="tool-add"
        onClick={onToggleCatalog}
      >
        <Plus size={16} strokeWidth={1.5} />
      </button>

      <div className="flex-1" />

      <button
        type="button"
        className={`flex h-8 w-8 items-center justify-center rounded-control transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
          xray ? 'bg-accent text-white' : 'text-text-secondary hover:bg-white/5 hover:text-text'
        }`}
        aria-pressed={xray}
        title="Scan x-ray (T)"
        aria-label="Toggle scan x-ray"
        data-testid="tool-xray"
        onClick={() => setXray(!xray)}
      >
        <Scan size={16} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        className="flex h-8 w-8 items-center justify-center rounded-control text-text-secondary transition-colors hover:bg-white/5 hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
        title="Keyboard shortcuts (?)"
        aria-label="Show keyboard shortcuts"
        data-testid="tool-help"
        onClick={() => setShortcutOverlayOpen(true)}
      >
        <HelpCircle size={16} strokeWidth={1.5} />
      </button>
    </nav>
  );
}
