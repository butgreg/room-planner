// Floating measurements panel for P2. The plan docks this list at the bottom of the P3+
// catalog drawer; until that drawer exists, it floats as its own translucent card (bottom-left)
// so measurements taken with MeasureTool are visible, renameable, selectable, and deletable.

import { Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Measurement } from '@/core/types';
import { formatDual } from '@/core/units';
import { useStore } from '@/state/store';

function MeasurementRow({ measurement }: { measurement: Measurement }) {
  const selectedId = useStore((s) => s.selection.selectedId);
  const setSelected = useStore((s) => s.setSelected);
  const removeMeasurement = useStore((s) => s.removeMeasurement);
  const renameMeasurement = useStore((s) => s.renameMeasurement);

  const [isEditing, setIsEditing] = useState(false);
  const [draftName, setDraftName] = useState(measurement.name ?? '');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isEditing) inputRef.current?.focus();
  }, [isEditing]);

  const isSelected = selectedId === measurement.id;
  const distance = Math.hypot(
    measurement.b[0] - measurement.a[0],
    measurement.b[1] - measurement.a[1],
    measurement.b[2] - measurement.a[2],
  );
  const { metric, imperial } = formatDual(distance);

  const commitRename = () => {
    setIsEditing(false);
    const trimmed = draftName.trim();
    const nextName = trimmed.length > 0 ? trimmed : undefined;
    if (nextName === measurement.name) return;
    renameMeasurement(measurement.id, nextName);
  };

  return (
    <li
      className={`group flex items-center gap-2 rounded-control px-2 py-1.5 transition-colors ${
        isSelected ? 'bg-accent/15' : 'hover:bg-white/5'
      }`}
      data-testid="measurement-row"
      data-selected={isSelected}
    >
      <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
        {isEditing ? (
          <input
            ref={inputRef}
            className="w-full rounded-control border border-accent bg-canvas px-1 py-0.5 text-[13px] text-text focus-visible:outline-none"
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename();
              if (e.key === 'Escape') {
                setDraftName(measurement.name ?? '');
                setIsEditing(false);
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="w-full truncate rounded-control text-left text-[13px] text-text hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
            title="Click to select, double-click to rename"
            onClick={() => setSelected(measurement.id)}
            onDoubleClick={() => {
              setDraftName(measurement.name ?? '');
              setIsEditing(true);
            }}
          >
            {measurement.name ?? 'Measurement'}
          </button>
        )}
        <button
          type="button"
          className="tabular-nums text-left text-[11px] text-text-secondary focus-visible:outline-none"
          onClick={() => setSelected(measurement.id)}
        >
          {metric} <span className="text-text-secondary/70">/</span> {imperial}
        </button>
      </div>
      <button
        type="button"
        className="rounded-control p-1 text-text-secondary opacity-0 transition-opacity hover:text-danger focus-visible:opacity-100 focus-visible:outline-none group-hover:opacity-100"
        title="Delete measurement (Del)"
        aria-label="Delete measurement"
        onClick={() => removeMeasurement(measurement.id)}
      >
        <Trash2 size={16} strokeWidth={1.5} />
      </button>
    </li>
  );
}

export function MeasurementsList() {
  const measurements = useStore((s) => s.doc.measurements);
  const entries = Object.values(measurements).sort((a, b) => a.createdAt - b.createdAt);

  if (entries.length === 0) return null;

  return (
    <div
      className="absolute bottom-4 left-16 z-20 w-[240px] rounded-panel border border-border bg-panel py-2"
      style={{ backdropFilter: 'blur(8px)' }}
      data-testid="measurements-list"
    >
      <h2 className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-text-secondary">
        Measurements
      </h2>
      <ul className="flex max-h-64 flex-col gap-0.5 overflow-y-auto px-1">
        {entries.map((m) => (
          <MeasurementRow key={m.id} measurement={m} />
        ))}
      </ul>
    </div>
  );
}
