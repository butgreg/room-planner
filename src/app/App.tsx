import { Profiler, useEffect } from 'react';
import { recordCommit } from '@/app/commitCounter';
import { useGlobalShortcuts } from '@/app/shortcuts';
import { installTestHook } from '@/app/testHook';
import { Viewport } from '@/app/Viewport';
import { startAutosave } from '@/persistence/autosave';
import { restoreLastProject } from '@/persistence/bootstrap';
import { useStore } from '@/state/store';
import { CatalogDrawer } from '@/ui/CatalogDrawer';
import { EmptyState } from '@/ui/EmptyState';
import { HintBar } from '@/ui/HintBar';
import { Inspector } from '@/ui/Inspector';
import { LoadingOverlay } from '@/ui/LoadingOverlay';
import { MeasurementsList } from '@/ui/MeasurementsList';
import { ShortcutOverlay } from '@/ui/ShortcutOverlay';
import { ToolRail } from '@/ui/ToolRail';
import { TopBar } from '@/ui/TopBar';

function AppBody() {
  const hasScan = useStore((s) => s.doc.scan !== null);
  const isLoading = useStore((s) => s.scanLoad.status === 'loading');
  const scanError = useStore((s) => s.scanLoad.error);
  const clearScanError = useStore((s) => s.clearScanError);
  const catalogOpen = useStore((s) => s.ui.catalogOpen);
  const setCatalogOpen = useStore((s) => s.setCatalogOpen);

  useEffect(() => {
    installTestHook();
    void restoreLastProject();
    return startAutosave();
  }, []);

  useGlobalShortcuts();

  return (
    <div className="relative h-full w-full overflow-hidden bg-canvas">
      <Viewport />
      <TopBar />
      {!hasScan && !isLoading && <EmptyState />}
      <LoadingOverlay />
      {hasScan && (
        <ToolRail catalogOpen={catalogOpen} onToggleCatalog={() => setCatalogOpen(!catalogOpen)} />
      )}
      {hasScan && <CatalogDrawer open={catalogOpen} onClose={() => setCatalogOpen(false)} />}
      {hasScan && <Inspector />}
      {hasScan && <MeasurementsList />}
      {hasScan && <HintBar />}
      <ShortcutOverlay />
      {scanError && (
        <div
          className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-panel border border-danger bg-panel px-4 py-2 text-[13px] text-text"
          style={{ backdropFilter: 'blur(8px)' }}
          data-testid="scan-error"
        >
          <span className="text-danger">Couldn&apos;t load scan:</span>
          <span>{scanError}</span>
          <button
            type="button"
            className="text-text-secondary hover:text-text"
            onClick={clearScanError}
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Root component. In DEV builds only, wraps the whole DOM tree in a `<Profiler>` that feeds
 * `app/commitCounter.ts` - the seam e2e specs read via `window.__shelves.getCommitCount()` to
 * assert "exactly one React commit per gesture" (CLAUDE.md invariant #4, P3 build-order e2e spec).
 * `Profiler` is excluded from production builds the same way `installTestHook` is (see
 * testHook.ts's header comment): `import.meta.env.DEV` is statically replaced by Vite, so the
 * `else` branch - and everything commitCounter.ts adds - is dead code eliminated from `npm run
 * build` output, never shipped or paying any measurement overhead for real users.
 */
export function App() {
  if (import.meta.env.DEV) {
    return (
      <Profiler id="shelves-root" onRender={recordCommit}>
        <AppBody />
      </Profiler>
    );
  }
  return <AppBody />;
}
