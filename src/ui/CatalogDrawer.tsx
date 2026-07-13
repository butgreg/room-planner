// P3 catalog drawer: 280px, slides over the canvas from behind the left rail (never a
// layout-shifting flex panel - see the plan's UI section). Only the "Parametric" section is real
// this phase; Library/Your models are P5, the measurements list stays its own floating panel
// (P2 precedent) rather than folding in here, since that would risk regressing its
// rename/select/delete behavior for no P3 benefit.
//
// Catalog -> placement handoff: picking a card writes `transientStore`'s `pendingPlacement`
// (the seam documented in `state/transient.ts`) and calls `setActiveTool('place')`. From there
// `scene/InteractionController.tsx` (already wired) drives the ghost/drop via
// `interaction/machines/place.ts` - this module never touches the scene or interaction layers
// directly, only the store/transient store, per the ui/<->scene purity boundary.
//
// A click-to-arm-then-click-to-drop flow (rather than real drag-out-of-the-drawer physics) is
// deliberate and plan-compliant: `place.ts`'s machine already supports "click card, tool becomes
// place, click in the scene to drop, Shift+click stays armed for repeated placement" without any
// drag-and-drop plumbing, and dragging a DOM element with pointer capture over a canvas that owns
// its own pointer/raycast handling is unreliable (per the plan's explicit "pointer events, not
// HTML5 DnD" note) - a click-arm flow gets the same UX with far less risk.

import { Armchair, Box, ChefHat, Refrigerator, Search, UploadCloud, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AssetRef, Dims, ParametricCategory, ParametricDef, ParamValues } from '@/core/types';
import { CURATED_LIBRARY, type CuratedLibraryEntry } from '@/library/manifest';
import { getOrRenderThumbnail } from '@/library/thumbnails';
import { listParametricDefs } from '@/parametric/registry';
import type { UploadedAssetRow } from '@/persistence/uploadedAssets';
import { listUploadedAssets } from '@/persistence/uploadedAssets';
import { useStore } from '@/state/store';
import { transientStore } from '@/state/transient';
import { UploadDimsDialog } from '@/ui/UploadDimsDialog';

const CATEGORY_ICONS: Record<ParametricCategory, typeof Box> = {
  storage: Box,
  kitchen: ChefHat,
  appliance: Refrigerator,
  furniture: Armchair,
};

const CATEGORY_LABELS: Record<ParametricCategory, string> = {
  storage: 'Storage',
  kitchen: 'Kitchen',
  appliance: 'Appliance',
  furniture: 'Furniture',
};

function defaultParamValues(def: ParametricDef): ParamValues {
  return Object.fromEntries(def.params.map((p) => [p.id, p.default]));
}

function CatalogCard({ def }: { def: ParametricDef }) {
  const setActiveTool = useStore((s) => s.setActiveTool);
  const Icon = CATEGORY_ICONS[def.category];

  const pick = () => {
    const params = defaultParamValues(def);
    transientStore.setState({
      pendingPlacement: {
        kind: 'parametric',
        name: def.label,
        typeId: def.typeId,
        params,
        boundingSize: def.boundingSize(params),
      },
    });
    setActiveTool('place');
  };

  return (
    <button
      type="button"
      className="flex items-center gap-2.5 rounded-control px-2 py-2 text-left transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
      title={`Place ${def.label}`}
      data-testid={`catalog-card-${def.typeId}`}
      onClick={pick}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-border text-text-secondary">
        <Icon size={16} strokeWidth={1.5} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-[13px] text-text">{def.label}</span>
        <span className="text-[11px] text-text-secondary">{CATEGORY_LABELS[def.category]}</span>
      </span>
    </button>
  );
}

/** Shared card shell for asset-backed catalog entries (curated library + uploaded models) -
 * structurally identical to `CatalogCard` above but keyed off an `AssetRef`/`Dims` pair instead
 * of a `ParametricDef`, and rendering a thumbnail (once `getOrRenderThumbnail` resolves) instead
 * of a fixed category icon. */
function AssetCard({
  name,
  subtitle,
  assetRef,
  dims,
  testId,
}: {
  name: string;
  subtitle: string;
  assetRef: AssetRef;
  dims: Dims;
  testId: string;
}) {
  const setActiveTool = useStore((s) => s.setActiveTool);
  const [thumbnail, setThumbnail] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: assetRef/dims are re-created per render; the id/hash below is the real, stable identity.
  useEffect(() => {
    let cancelled = false;
    getOrRenderThumbnail(assetRef, dims)
      .then((url) => {
        if (!cancelled) setThumbnail(url);
      })
      .catch(() => {
        // Thumbnail rendering is best-effort - the placeholder icon stays if it fails.
      });
    return () => {
      cancelled = true;
    };
  }, [assetRef.source === 'curated' ? assetRef.id : assetRef.hash]);

  const pick = () => {
    transientStore.setState({
      pendingPlacement: { kind: 'asset', name, assetRef, boundingSize: dims },
    });
    setActiveTool('place');
  };

  return (
    <button
      type="button"
      className="flex items-center gap-2.5 rounded-control px-2 py-2 text-left transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
      title={`Place ${name}`}
      data-testid={testId}
      onClick={pick}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-control border border-border text-text-secondary">
        {thumbnail ? (
          <img src={thumbnail} alt="" className="h-full w-full object-cover" />
        ) : (
          <Box size={16} strokeWidth={1.5} />
        )}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-[13px] text-text">{name}</span>
        <span className="truncate text-[11px] text-text-secondary">{subtitle}</span>
      </span>
    </button>
  );
}

function LibrarySection({ entries }: { entries: CuratedLibraryEntry[] }) {
  return (
    <div className="pt-2">
      <div className="px-3 pb-1">
        <h3 className="text-[11px] font-medium uppercase tracking-wide text-text-secondary">
          Library
        </h3>
      </div>
      <div className="flex flex-col gap-0.5 px-1">
        {entries.map((entry) => (
          <AssetCard
            key={entry.id}
            name={entry.label}
            subtitle={CATEGORY_LABELS[entry.category]}
            assetRef={{ source: 'curated', id: entry.id }}
            dims={entry.dims}
            testId={`catalog-card-curated-${entry.id}`}
          />
        ))}
        {entries.length === 0 && (
          <p className="px-2 py-1 text-[11px] text-text-secondary">No matches</p>
        )}
      </div>
    </div>
  );
}

function formatDims(dims: Dims): string {
  return `${dims.width.toFixed(2)} x ${dims.depth.toFixed(2)} x ${dims.height.toFixed(2)} m`;
}

function YourModelsSection({ query }: { query: string }) {
  const [rows, setRows] = useState<UploadedAssetRow[]>([]);
  const [dialogFile, setDialogFile] = useState<File | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const refresh = () => {
    void listUploadedAssets().then(setRows);
  };

  useEffect(refresh, []);

  const filtered = rows.filter((row) =>
    row.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <div className="pt-2">
      <div className="flex items-center justify-between px-3 pb-1">
        <h3 className="text-[11px] font-medium uppercase tracking-wide text-text-secondary">
          Your models
        </h3>
        <button
          type="button"
          className="rounded-control p-1 text-text-secondary transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
          title="Upload a model (.glb)"
          aria-label="Upload a model"
          data-testid="upload-model-trigger"
          onClick={() => inputRef.current?.click()}
        >
          <UploadCloud size={16} strokeWidth={1.5} />
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".glb,model/gltf-binary"
          className="hidden"
          data-testid="upload-model-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) setDialogFile(file);
          }}
        />
      </div>
      <div className="flex flex-col gap-0.5 px-1">
        {filtered.map((row) => (
          <AssetCard
            key={row.hash}
            name={row.name}
            subtitle={formatDims(row.dims)}
            assetRef={{ source: 'idb', hash: row.hash }}
            dims={row.dims}
            testId={`catalog-card-uploaded-${row.hash}`}
          />
        ))}
        {filtered.length === 0 && rows.length > 0 && (
          <p className="px-2 py-1 text-[11px] text-text-secondary">No matches</p>
        )}
        {rows.length === 0 && (
          <p className="px-2 py-1 text-[11px] text-text-secondary/70">
            Upload a .glb model to place it here.
          </p>
        )}
      </div>
      {dialogFile && (
        <UploadDimsDialog
          file={dialogFile}
          onClose={() => setDialogFile(null)}
          onConfirmed={() => {
            setDialogFile(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

export function CatalogDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const activeTool = useStore((s) => s.tool.activeTool);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const prevToolRef = useRef(activeTool);

  // Auto-collapse once the place tool exits (a completed drop via `exit-place-tool`, or an Esc
  // mid-armed-placement cancelling back to `select` - `hasActiveGesture()` in
  // `InteractionController.tsx` treats the whole place tool as "active", so Esc there already
  // routes to `cancelActiveTool()` rather than falling through to us).
  useEffect(() => {
    if (open && prevToolRef.current === 'place' && activeTool !== 'place') {
      onClose();
    }
    prevToolRef.current = activeTool;
  }, [activeTool, open, onClose]);

  // Click-outside-to-close: purely a ui/ DOM concern (never touches scene/interaction), so it's
  // safe to own here even though the plan's fuller Esc-cascade ('drawer' leaf) needs a store field
  // this phase doesn't add - see `interaction/gestures.ts`'s `nextEscTarget` doc.
  //
  // REAL BUG, found and fixed here (P6 viewport-golden e2e coverage - see
  // e2e/viewport-p6.spec.ts's `armParametricPlacement` helper): `ui/ToolRail.tsx`'s "Add"
  // rail button (`data-testid="tool-add"`) lives OUTSIDE this drawer's own DOM subtree
  // (`rootRef`), by construction - it's a sibling panel, not a descendant. Clicking it a SECOND
  // time to close an already-open drawer therefore fired BOTH handlers on the same physical
  // click: this effect's `pointerdown` listener (capture phase, fires first) saw a target outside
  // `rootRef` and called `onClose()`; then the button's own `onClick` (`onToggleCatalog` in
  // `app/App.tsx`, a plain `setCatalogOpen(!catalogOpen)`) fired on the subsequent native `click`
  // event - by then React had already committed the `pointerdown`-triggered close (a real user's
  // mousedown-then-mouseup is never perfectly synchronous with React's render commit), so the
  // toggle's `catalogOpen` closure read the FRESH, already-`false` value and flipped it straight
  // back to `true` - silently reopening the drawer the same click was meant to close. Net effect:
  // clicking "Add" a second time while the drawer was open never actually closed it. Excluding
  // the toggle button itself from "outside" here leaves it as the sole source of truth for clicks
  // on itself, which is the correct fix (matches the common "ignore the trigger element" pattern
  // for click-outside handlers generally).
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      const target = e.target;
      if (target instanceof Element && target.closest('[data-testid="tool-add"]')) return;
      if (rootRef.current && !rootRef.current.contains(target as Node)) onClose();
    }
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open, onClose]);

  // Esc-to-close: the header's close button is titled "Close (Esc)", a promise now kept entirely
  // by `scene/InteractionController.tsx`'s Esc cascade (`interaction/gestures.ts`'s
  // `nextEscTarget`, gesture -> selection -> drawer priority), which reads the real
  // `ui.catalogOpen` and calls `setCatalogOpen(false)` when the cascade resolves to `'drawer'` -
  // see that module's `onKeyDown`. This component used to duplicate that logic here (P3-era,
  // before `ui.catalogOpen` existed for InteractionController to read), but a second,
  // independent Esc handler checking only `selection.selectedId` - not `hasActiveGesture()` -
  // let the drawer close on the SAME keypress that should have been consumed by an in-progress
  // gesture instead (e.g. Escape during a mid-placement measure click), double-handling one
  // keypress and violating the tested gesture > selection > drawer priority. Removed rather than
  // patched: there is now exactly one Esc-cascade owner, not two that need to agree.

  const normalizedQuery = query.trim().toLowerCase();
  const defs = listParametricDefs().filter((def) =>
    def.label.toLowerCase().includes(normalizedQuery),
  );
  const curatedEntries = CURATED_LIBRARY.filter((entry) =>
    entry.label.toLowerCase().includes(normalizedQuery),
  );

  return (
    <aside
      ref={rootRef}
      className={`absolute bottom-0 left-12 top-11 z-20 flex w-[280px] flex-col border-r border-border bg-panel transition-transform duration-150 ease-out ${
        open ? 'translate-x-0' : '-translate-x-full pointer-events-none'
      }`}
      style={{ backdropFilter: 'blur(8px)' }}
      data-testid="catalog-drawer"
      aria-hidden={!open}
    >
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <h2 className="text-[13px] font-medium text-text">Add furniture</h2>
        <button
          type="button"
          className="rounded-control p-1 text-text-secondary hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
          title="Close (Esc)"
          aria-label="Close catalog"
          onClick={onClose}
        >
          <X size={16} strokeWidth={1.5} />
        </button>
      </div>

      <div className="flex items-center gap-1.5 border-b border-border px-3 py-2">
        <Search size={14} strokeWidth={1.5} className="shrink-0 text-text-secondary" />
        <input
          type="text"
          className="w-full bg-transparent text-[13px] text-text placeholder:text-text-secondary focus-visible:outline-none"
          placeholder="Search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-testid="catalog-search"
        />
      </div>

      <div className="flex-1 overflow-y-auto py-2">
        <div className="px-3 pb-1">
          <h3 className="text-[11px] font-medium uppercase tracking-wide text-text-secondary">
            Parametric
          </h3>
        </div>
        <div className="flex flex-col gap-0.5 px-1">
          {defs.map((def) => (
            <CatalogCard key={def.typeId} def={def} />
          ))}
          {defs.length === 0 && (
            <p className="px-2 py-1 text-[11px] text-text-secondary">No matches</p>
          )}
        </div>

        <LibrarySection entries={curatedEntries} />
        <YourModelsSection query={query} />
      </div>
    </aside>
  );
}
