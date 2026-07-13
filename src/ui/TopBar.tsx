// P6 top bar: app mark, inline-editable project name, save-state dot, undo/redo, `m|ft` unit
// toggle, grid-snap (visual grid) toggle, and the "..." menu (New/Open/Export/Import). Only talks
// to the store, `persistence/projects.ts`'s `listProjects` (a pure idb read), and
// `persistence/exportImport.ts`'s `exportProject`/`importProject` - never `three`/
// `@react-three/fiber`, per the ui/<->scene purity boundary.

import {
  Check,
  Download,
  Grid3x3,
  MoreHorizontal,
  Pencil,
  Plus,
  Redo2,
  Undo2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectMeta } from '@/core/types';
import { exportProject, importProject } from '@/persistence/exportImport';
import { listProjects } from '@/persistence/projects';
import { useStore } from '@/state/store';

function SaveStateDot() {
  const saveState = useStore((s) => s.project.saveState);

  const dotClass =
    saveState === 'dirty'
      ? 'bg-danger'
      : saveState === 'saving'
        ? 'bg-accent animate-pulse'
        : 'bg-accent';

  const label = saveState === 'dirty' ? 'Unsaved' : saveState === 'saving' ? 'Saving…' : 'Saved';

  return (
    <span
      className="flex items-center gap-1.5 text-[11px] text-text-secondary"
      data-testid="save-state"
      data-save-state={saveState}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} aria-hidden="true" />
      {label}
    </span>
  );
}

function ProjectNameField() {
  const projectName = useStore((s) => s.project.projectName);
  const renameProject = useStore((s) => s.renameProject);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(projectName);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!editing) setDraft(projectName);
  }, [projectName, editing]);

  const startEditing = () => {
    setDraft(projectName);
    setEditing(true);
  };

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const commit = () => {
    const trimmed = draft.trim();
    setEditing(false);
    if (!trimmed || trimmed === projectName) {
      setDraft(projectName);
      return;
    }
    void renameProject(trimmed);
  };

  const cancel = () => {
    setDraft(projectName);
    setEditing(false);
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        className="w-44 rounded-control border border-border bg-canvas px-1.5 py-0.5 text-[13px] text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
        value={draft}
        data-testid="project-name-input"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            e.stopPropagation();
            cancel();
          }
        }}
      />
    );
  }

  return (
    <button
      type="button"
      className="group flex items-center gap-1.5 rounded-control px-1.5 py-0.5 text-left transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
      title="Rename project"
      data-testid="project-name"
      onClick={startEditing}
    >
      <span className="max-w-[220px] truncate text-[13px] text-text">{projectName}</span>
      <Pencil
        size={11}
        strokeWidth={1.5}
        className="shrink-0 text-text-secondary opacity-0 transition-opacity group-hover:opacity-100"
      />
    </button>
  );
}

function OpenProjectSubmenu({ onDone }: { onDone: () => void }) {
  const openProject = useStore((s) => s.openProject);
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listProjects().then((list) => {
      if (!cancelled) setProjects(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (projects === null) {
    return <p className="px-3 py-2 text-[11px] text-text-secondary">Loading…</p>;
  }

  if (projects.length === 0) {
    return <p className="px-3 py-2 text-[11px] text-text-secondary">No other projects yet</p>;
  }

  return (
    <div className="flex max-h-64 flex-col overflow-y-auto py-1">
      {projects.map((p) => (
        <button
          key={p.id}
          type="button"
          className="flex flex-col items-start gap-0 px-3 py-1.5 text-left transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-inset"
          data-testid="project-open-item"
          onClick={() => {
            void openProject(p.id);
            onDone();
          }}
        >
          <span className="w-full truncate text-[13px] text-text">{p.name}</span>
          <span className="text-[11px] text-text-secondary">
            {new Date(p.updatedAt).toLocaleDateString()}
          </span>
        </button>
      ))}
    </div>
  );
}

function ProjectMenu() {
  const newProject = useStore((s) => s.newProject);
  const projectId = useStore((s) => s.project.projectId);
  const [open, setOpen] = useState(false);
  const [openSubmenu, setOpenSubmenu] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const handleExport = useCallback(
    async (onDone: () => void) => {
      if (!projectId) return;
      setExportError(null);
      try {
        const blob = await exportProject(projectId);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const name = useStore.getState().project.projectName || 'project';
        a.href = url;
        a.download = `${name}.shelves`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        onDone();
      } catch (err) {
        setExportError(err instanceof Error ? err.message : 'Export failed.');
      }
    },
    [projectId],
  );

  const handleImportFile = useCallback(async (file: File | undefined, onDone: () => void) => {
    if (!file) return;
    setImportError(null);
    try {
      // `importProject` already switches the live store to the freshly-imported project itself
      // (reusing `openProject`'s scan-rebuild/dispose/switchToken correctness internally) - calling
      // `openProject` again here would redundantly re-parse/re-decimate/re-BVH the same scan a
      // second time back-to-back (a real bug found in review: doubles the wait and visibly
      // reloads the viewport right after it already rendered).
      await importProject(file);
      onDone();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import failed.');
    }
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    setOpenSubmenu(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close();
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      // Stop this Escape from also reaching scene/InteractionController.tsx's bubble-phase
      // cascade listener on the same keypress - without this, dismissing the menu could ALSO
      // clear the current selection (or close the catalog drawer) in one keystroke. Same bug
      // class already found and fixed for ui/CatalogDrawer.tsx and ui/ShortcutOverlay.tsx - see
      // ShortcutOverlay.tsx's Escape handler for the fuller explanation of why this must be a
      // capture-phase listener that stops propagation, not just closes locally.
      e.stopPropagation();
      close();
    }
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, close]);

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        className="rounded-control p-1 text-text-secondary transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
        title="More"
        aria-label="Project menu"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="project-menu-button"
        onClick={() => {
          setOpen((v) => !v);
          setOpenSubmenu(false);
        }}
      >
        <MoreHorizontal size={16} strokeWidth={1.5} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-40 mt-1 w-48 rounded-panel border border-border bg-panel py-1"
          style={{ backdropFilter: 'blur(8px)' }}
        >
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] text-text transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-inset"
            data-testid="project-menu-new"
            onClick={() => {
              void newProject();
              close();
            }}
          >
            <Plus size={14} strokeWidth={1.5} className="text-text-secondary" />
            New
          </button>

          <div className="relative">
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={openSubmenu}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] text-text transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-inset"
              data-testid="project-menu-open"
              onClick={() => setOpenSubmenu((v) => !v)}
            >
              <Check
                size={14}
                strokeWidth={1.5}
                className={`text-text-secondary ${openSubmenu ? '' : 'invisible'}`}
              />
              Open
            </button>

            {openSubmenu && (
              <div
                role="menu"
                className="absolute right-full top-0 z-40 mr-1 w-56 overflow-hidden rounded-panel border border-border bg-panel"
                style={{ backdropFilter: 'blur(8px)' }}
                data-testid="project-open-list"
              >
                <OpenProjectSubmenu onDone={close} />
              </div>
            )}
          </div>

          <div className="my-1 h-px bg-border" />

          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] text-text transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-inset disabled:cursor-not-allowed disabled:opacity-50"
            data-testid="project-menu-export"
            disabled={!projectId}
            onClick={() => {
              void handleExport(close);
            }}
          >
            <Download size={14} strokeWidth={1.5} className="text-text-secondary" />
            Export
          </button>

          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] text-text transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-inset"
            data-testid="project-menu-import"
            onClick={() => importInputRef.current?.click()}
          >
            <Upload size={14} strokeWidth={1.5} className="text-text-secondary" />
            Import
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".shelves"
            className="hidden"
            data-testid="project-import-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void handleImportFile(file, close);
            }}
          />

          {(exportError || importError) && (
            <p className="px-3 pt-1 text-[11px] text-danger">{exportError ?? importError}</p>
          )}
        </div>
      )}
    </div>
  );
}

function UndoRedoButtons() {
  const canUndo = useStore((s) => s.history.canUndo);
  const canRedo = useStore((s) => s.history.canRedo);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);

  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        className="flex h-6 w-6 items-center justify-center rounded-control text-text-secondary transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:text-text-secondary"
        title="Undo (Ctrl+Z)"
        aria-label="Undo"
        data-testid="undo-button"
        disabled={!canUndo}
        onClick={() => undo()}
      >
        <Undo2 size={16} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        className="flex h-6 w-6 items-center justify-center rounded-control text-text-secondary transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:text-text-secondary"
        title="Redo (Ctrl+Shift+Z)"
        aria-label="Redo"
        data-testid="redo-button"
        disabled={!canRedo}
        onClick={() => redo()}
      >
        <Redo2 size={16} strokeWidth={1.5} />
      </button>
    </div>
  );
}

function GridToggleButton() {
  const gridVisible = useStore((s) => s.prefs.gridVisible);
  const setGridVisible = useStore((s) => s.setGridVisible);

  return (
    <button
      type="button"
      className={`flex h-6 w-6 items-center justify-center rounded-control transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
        gridVisible ? 'bg-accent text-white' : 'text-text-secondary hover:text-text'
      }`}
      aria-pressed={gridVisible}
      title="Toggle grid (G)"
      aria-label="Toggle grid"
      data-testid="grid-toggle"
      onClick={() => setGridVisible(!gridVisible)}
    >
      <Grid3x3 size={16} strokeWidth={1.5} />
    </button>
  );
}

export function TopBar() {
  const unit = useStore((s) => s.prefs.unit);
  const setUnit = useStore((s) => s.setUnit);

  // The plan's top-bar control is the metric/imperial system switch, not the full 5-unit
  // DisplayUnit selector - 'ftin' is the imperial system's display unit.
  const isImperial = unit === 'ftin';

  return (
    <header
      className="absolute inset-x-0 top-0 z-30 flex h-11 items-center justify-between border-b border-border bg-panel px-3"
      style={{ backdropFilter: 'blur(8px)' }}
      data-testid="top-bar"
    >
      <div className="flex items-center gap-3">
        <span className="text-[13px] font-medium text-text">Shelves</span>
        <ProjectNameField />
        <SaveStateDot />
        <UndoRedoButtons />
      </div>

      <div className="flex items-center gap-2">
        <GridToggleButton />
        <fieldset
          aria-label="Unit system"
          className="m-0 flex overflow-hidden rounded-control border border-border p-0"
        >
          <button
            type="button"
            className={`px-2.5 py-1 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
              !isImperial ? 'bg-accent text-white' : 'text-text-secondary hover:text-text'
            }`}
            aria-pressed={!isImperial}
            title="Metric units (U)"
            onClick={() => setUnit('m')}
          >
            m
          </button>
          <button
            type="button"
            className={`px-2.5 py-1 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
              isImperial ? 'bg-accent text-white' : 'text-text-secondary hover:text-text'
            }`}
            aria-pressed={isImperial}
            title="Imperial units (U)"
            onClick={() => setUnit('ftin')}
          >
            ft
          </button>
        </fieldset>

        <ProjectMenu />
      </div>
    </header>
  );
}
