// Full keyboard-map reference modal, shown when `ui.shortcutOverlayOpen` is true (`app/
// shortcuts.ts`'s `?` key sets it; this component also opens/closes it directly for the header
// close button, backdrop click, and its own Esc handler - deliberately NOT relying on
// `scene/InteractionController.tsx`'s Esc cascade, which doesn't model this target). Reuses
// `UploadDimsDialog.tsx`'s modal-overlay pattern (`fixed inset-0 bg-black/40` + centered panel).

import { X } from 'lucide-react';
import { useEffect } from 'react';
import { useStore } from '@/state/store';

interface ShortcutEntry {
  keys: string;
  description: string;
}

interface ShortcutGroup {
  title: string;
  entries: ShortcutEntry[];
}

const GROUPS: ShortcutGroup[] = [
  {
    title: 'Tools',
    entries: [
      { keys: 'V', description: 'Select tool' },
      { keys: 'M', description: 'Measure tool' },
      { keys: 'A', description: 'Add furniture (opens catalog)' },
      { keys: 'Esc', description: 'Cancel gesture -> clear selection -> close drawer' },
    ],
  },
  {
    title: 'Edit',
    entries: [
      { keys: 'Del', description: 'Delete selected object/measurement' },
      { keys: 'Ctrl+Z', description: 'Undo' },
      { keys: 'Ctrl+Shift+Z / Ctrl+Y', description: 'Redo' },
      { keys: 'Ctrl+D', description: 'Duplicate selected object' },
      { keys: '[ / ]', description: 'Rotate selected object' },
      { keys: 'Arrow keys', description: 'Nudge selected object 1 cm (Shift: 10 cm)' },
      { keys: 'Alt (hold)', description: 'Disable snapping / free wall height' },
    ],
  },
  {
    title: 'View',
    entries: [
      { keys: 'F', description: 'Frame the scene' },
      { keys: 'G', description: 'Toggle grid' },
      { keys: 'U', description: 'Toggle units (m / ft)' },
      { keys: 'T', description: 'Toggle scan x-ray' },
    ],
  },
  {
    title: 'File',
    entries: [
      { keys: 'Ctrl+S', description: 'Save project' },
      { keys: '?', description: 'Toggle this shortcut reference' },
    ],
  },
];

export function ShortcutOverlay() {
  const open = useStore((s) => s.ui.shortcutOverlayOpen);
  const setShortcutOverlayOpen = useStore((s) => s.setShortcutOverlayOpen);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault();
        // REAL BUG, found and fixed here (P6 shortcuts e2e coverage - see
        // e2e/shortcuts.spec.ts's "? opens and closes the shortcut overlay" test): this listener
        // is capture-phase (registered with `true` below) so it runs BEFORE `app/shortcuts.ts`'s
        // own bubble-phase window keydown listener sees the same event. Without
        // `stopPropagation()`, that later listener's own `?`-key branch still ran afterward on
        // the SAME keydown and read `ui.shortcutOverlayOpen` fresh via `useStore.getState()` -
        // already flipped to `false` by this handler a moment earlier - then negated it AGAIN,
        // silently reopening the overlay this handler had just closed. Net effect: pressing `?`
        // a second time to close the overlay did nothing from a real user's perspective (it
        // closed and reopened within the same keystroke). `stopPropagation()` here keeps this
        // keydown from ever reaching that second listener at all, which is exactly right: this
        // handler has already fully handled the key.
        e.stopPropagation();
        setShortcutOverlayOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, setShortcutOverlayOpen]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/40"
      data-testid="shortcut-overlay"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) setShortcutOverlayOpen(false);
      }}
    >
      <div
        className="max-h-[80vh] w-[520px] overflow-y-auto rounded-panel border border-border bg-panel p-4"
        style={{ backdropFilter: 'blur(8px)' }}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[13px] font-medium text-text">Keyboard shortcuts</h2>
          <button
            type="button"
            className="rounded-control p-1 text-text-secondary transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
            title="Close (Esc)"
            aria-label="Close shortcut reference"
            data-testid="shortcut-overlay-close"
            onClick={() => setShortcutOverlayOpen(false)}
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-x-6 gap-y-4">
          {GROUPS.map((group) => (
            <div key={group.title}>
              <h3 className="pb-1.5 text-[11px] font-medium uppercase tracking-wide text-text-secondary">
                {group.title}
              </h3>
              <div className="flex flex-col gap-1">
                {group.entries.map((entry) => (
                  <div key={entry.keys} className="flex items-baseline justify-between gap-3">
                    <span className="text-[13px] text-text-secondary">{entry.description}</span>
                    <kbd className="tabular-nums shrink-0 rounded-control border border-border bg-canvas px-1.5 py-0.5 text-[11px] text-text">
                      {entry.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
