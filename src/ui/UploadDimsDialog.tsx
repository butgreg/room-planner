// P5 upload flow, step 2: once a user picks a .glb via the "Your models" section's file input,
// `CatalogDrawer.tsx` hands the raw `File` to this modal. It calls `library/importUpload.ts`'s
// `parseUpload` to hash the file and get a raw (unscaled) bounding box, then asks the user to
// confirm ONE true real-world dimension (height, hardcoded per the plan - see the ui-engineer
// task doc) so `confirmUpload` can derive the correct uniform scale and persist the asset. This
// module never touches `scene/`/`three` directly - `parseUpload`'s `previewGroup` (a THREE.Group)
// is accepted but intentionally unused here; a live 3D preview is a nice-to-have this phase
// skips in favor of just the numeric dims form, consistent with the plan's P5 scope.
//
// Reuses `Inspector.tsx`'s exact `formatLength`/`parseLength` pair so typed input (e.g. `2'6"`)
// parses identically everywhere in the app - no bespoke parsing here.

import { useEffect, useRef, useState } from 'react';
import type { Dims } from '@/core/types';
import { formatLength, parseLength } from '@/core/units';
import { confirmUpload, parseUpload } from '@/library/importUpload';
import { useStore } from '@/state/store';

type LoadState =
  | { status: 'parsing' }
  | { status: 'ready'; hash: string; rawDims: Dims }
  | { status: 'error'; message: string }
  | { status: 'confirming'; hash: string; rawDims: Dims };

export function UploadDimsDialog({
  file,
  onClose,
  onConfirmed,
}: {
  file: File;
  onClose: () => void;
  onConfirmed: () => void;
}) {
  const unit = useStore((s) => s.prefs.unit);
  const [state, setState] = useState<LoadState>({ status: 'parsing' });
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const heightInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (state.status === 'ready') heightInputRef.current?.focus();
  }, [state.status]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per dialog instance; `unit` only seeds the initial draft text.
  useEffect(() => {
    let cancelled = false;
    parseUpload(file)
      .then(({ hash, rawDims }) => {
        if (cancelled) return;
        setState({ status: 'ready', hash, rawDims });
        setDraft(formatLength(rawDims.height, unit));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setState({
          status: 'error',
          message: err instanceof Error ? err.message : 'Could not read this file.',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [file]);

  const handleConfirm = async () => {
    if (state.status !== 'ready') return;
    const parsed = parseLength(draft, unit);
    if (parsed === null || parsed <= 0) {
      setError('Enter a valid height.');
      return;
    }
    setState({ status: 'confirming', hash: state.hash, rawDims: state.rawDims });
    try {
      await confirmUpload(file, state.hash, file.name, state.rawDims, 'height', parsed);
      onConfirmed();
    } catch (err) {
      setState({ status: 'ready', hash: state.hash, rawDims: state.rawDims });
      setError(err instanceof Error ? err.message : 'Could not save this model.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/40"
      data-testid="upload-dims-dialog"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-[320px] rounded-panel border border-border bg-panel p-3"
        style={{ backdropFilter: 'blur(8px)' }}
      >
        <h2 className="truncate text-[13px] font-medium text-text" title={file.name}>
          {file.name}
        </h2>

        {state.status === 'parsing' && (
          <p className="pt-3 text-[11px] text-text-secondary">Reading model...</p>
        )}

        {state.status === 'error' && (
          <>
            <p className="pt-3 text-[11px] text-danger">{state.message}</p>
            <div className="flex justify-end gap-1.5 pt-3">
              <button
                type="button"
                className="rounded-control px-2.5 py-1 text-[13px] text-text-secondary transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                onClick={onClose}
              >
                Close
              </button>
            </div>
          </>
        )}

        {(state.status === 'ready' || state.status === 'confirming') && (
          <>
            <p className="pt-3 text-[11px] text-text-secondary">
              Confirm this model's true height. Width and depth scale proportionally.
            </p>
            <label className="flex items-center justify-between gap-2 pt-2">
              <span className="text-[11px] text-text-secondary">Height</span>
              <input
                ref={heightInputRef}
                type="text"
                className="tabular-nums w-24 rounded-control border border-border bg-canvas px-1.5 py-0.5 text-right text-[13px] text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                value={draft}
                disabled={state.status === 'confirming'}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleConfirm();
                  if (e.key === 'Escape') onClose();
                }}
                data-testid="upload-dims-height-input"
              />
            </label>
            {error && <p className="pt-1 text-[11px] text-danger">{error}</p>}
            <div className="flex justify-end gap-1.5 pt-3">
              <button
                type="button"
                className="rounded-control px-2.5 py-1 text-[13px] text-text-secondary transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                onClick={onClose}
                disabled={state.status === 'confirming'}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-control bg-accent px-2.5 py-1 text-[13px] text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                onClick={() => void handleConfirm()}
                disabled={state.status === 'confirming'}
                data-testid="upload-dims-confirm"
              >
                {state.status === 'confirming' ? 'Saving...' : 'Confirm'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
