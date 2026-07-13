// P3 floating inspector: 300px card, top-right, rendered only when `selection.selectedId`
// resolves to a real `doc.objects` entry. "Dimensions" is auto-generated from the selected
// parametric object's `ParametricDef.params: ParamSpec[]` - this module must never grow a
// bespoke per-furniture-type field; every current and future def renders through the same
// `ParamField` dispatch on `spec.kind`. Asset objects (no real defs exist yet in P3) get a
// read-only dims display instead, just enough to not crash that path.
//
// Commits go through `updateObjectParams`/`updateObjectTransform` only (never a direct doc-slice
// setter, per CLAUDE.md's undo invariant) - length/position fields use a `mergeKey` per field so
// repeated retypes within 1s coalesce into one history entry, matching `renameMeasurement`'s
// established pattern.

import { Copy, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import type {
  AssetObject,
  DisplayUnit,
  ParametricObject,
  ParamSpec,
  ParamValue,
  ParamValues,
  PlacedObject,
  Vec3,
} from '@/core/types';
import { formatLength, parseLength } from '@/core/units';
import { getParametricDef } from '@/parametric/registry';
import { useStore } from '@/state/store';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// Every placed object's rotation is a pure Y-axis (yaw) quaternion in v1 (see
// `interaction/mathUtils.ts`'s module doc, which this module deliberately does not import - a
// two-line yaw<->quaternion conversion is not worth a dependency edge from ui/ into interaction/).
function yawFromQuat([, y, , w]: [number, number, number, number]): number {
  return 2 * Math.atan2(y, w);
}
function yawToQuat(yaw: number): [number, number, number, number] {
  return [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
}
function normalizeDegrees(deg: number): number {
  const wrapped = deg % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-b border-border py-2 last:border-b-0">
      <h3 className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-text-secondary">
        {title}
      </h3>
      <div className="flex flex-col gap-0.5">{children}</div>
    </div>
  );
}

function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-1">
      <span className="text-[11px] text-text-secondary">{label}</span>
      {children}
    </div>
  );
}

const inputClass =
  'tabular-nums w-24 rounded-control border border-border bg-canvas px-1.5 py-0.5 text-right text-[13px] text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent';

function LengthField({
  label,
  valueMeters,
  unit,
  min,
  max,
  onCommit,
}: {
  label: string;
  valueMeters: number;
  unit: DisplayUnit;
  min?: number;
  max?: number;
  onCommit: (meters: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => formatLength(valueMeters, unit));

  useEffect(() => {
    if (!editing) setDraft(formatLength(valueMeters, unit));
  }, [valueMeters, unit, editing]);

  const commit = () => {
    setEditing(false);
    const parsed = parseLength(draft, unit);
    if (parsed === null) {
      setDraft(formatLength(valueMeters, unit));
      return;
    }
    const next = min !== undefined && max !== undefined ? clamp(parsed, min, max) : parsed;
    if (Math.abs(next - valueMeters) < 1e-9) {
      setDraft(formatLength(valueMeters, unit));
      return;
    }
    onCommit(next);
  };

  return (
    <FieldRow label={label}>
      <input
        className={inputClass}
        value={draft}
        onFocus={() => setEditing(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            setDraft(formatLength(valueMeters, unit));
            setEditing(false);
            e.currentTarget.blur();
          }
        }}
      />
    </FieldRow>
  );
}

function CountField({
  label,
  value,
  min,
  max,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    if (!editing) setDraft(String(value));
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    const parsed = Number(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const next = clamp(Math.round(parsed), min, max);
    if (next === value) {
      setDraft(String(value));
      return;
    }
    onCommit(next);
  };

  return (
    <FieldRow label={label}>
      <input
        className={inputClass}
        inputMode="numeric"
        value={draft}
        onFocus={() => setEditing(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            setDraft(String(value));
            setEditing(false);
            e.currentTarget.blur();
          }
        }}
      />
    </FieldRow>
  );
}

function EnumField({
  label,
  value,
  options,
  onCommit,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onCommit: (value: string) => void;
}) {
  return (
    <FieldRow label={label}>
      <select
        className="rounded-control border border-border bg-canvas px-1.5 py-0.5 text-[13px] text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
        value={value}
        onChange={(e) => onCommit(e.target.value)}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </FieldRow>
  );
}

function BooleanField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: boolean;
  onCommit: (value: boolean) => void;
}) {
  return (
    <FieldRow label={label}>
      <input
        type="checkbox"
        className="h-4 w-4 rounded-control border border-border bg-canvas accent-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
        checked={value}
        onChange={(e) => onCommit(e.target.checked)}
      />
    </FieldRow>
  );
}

function ParamField({
  spec,
  value,
  unit,
  onCommit,
}: {
  spec: ParamSpec;
  value: ParamValue;
  unit: DisplayUnit;
  onCommit: (value: ParamValue) => void;
}) {
  switch (spec.kind) {
    case 'length':
      return (
        <LengthField
          label={spec.label}
          valueMeters={value as number}
          unit={unit}
          min={spec.min}
          max={spec.max}
          onCommit={onCommit}
        />
      );
    case 'count':
      return (
        <CountField
          label={spec.label}
          value={value as number}
          min={spec.min}
          max={spec.max}
          onCommit={onCommit}
        />
      );
    case 'enum':
      return (
        <EnumField
          label={spec.label}
          value={value as string}
          options={spec.options}
          onCommit={onCommit}
        />
      );
    case 'boolean':
      return <BooleanField label={spec.label} value={value as boolean} onCommit={onCommit} />;
    default: {
      const exhaustive: never = spec;
      return exhaustive;
    }
  }
}

function DimensionsSection({ object }: { object: ParametricObject }) {
  const unit = useStore((s) => s.prefs.unit);
  const updateObjectParams = useStore((s) => s.updateObjectParams);
  const def = getParametricDef(object.typeId);

  if (!def) {
    return (
      <Section title="Dimensions">
        <p className="px-3 py-1 text-[11px] text-text-secondary">Unknown type</p>
      </Section>
    );
  }

  const commit = (paramId: string, value: ParamValue) => {
    const before: ParamValues = object.params;
    let after: ParamValues = { ...before, [paramId]: value };
    if (def.onParamChange) after = def.onParamChange(paramId, after);
    updateObjectParams(object.id, before, after);
  };

  return (
    <Section title="Dimensions">
      {def.params.map((spec) => (
        <ParamField
          key={spec.id}
          spec={spec}
          value={object.params[spec.id] ?? spec.default}
          unit={unit}
          onCommit={(v) => commit(spec.id, v)}
        />
      ))}
    </Section>
  );
}

function ReadOnlyDimensionsSection({ object }: { object: AssetObject }) {
  const unit = useStore((s) => s.prefs.unit);
  return (
    <Section title="Dimensions">
      <FieldRow label="Width">
        <span className="tabular-nums text-[13px] text-text">
          {formatLength(object.dims.width, unit)}
        </span>
      </FieldRow>
      <FieldRow label="Depth">
        <span className="tabular-nums text-[13px] text-text">
          {formatLength(object.dims.depth, unit)}
        </span>
      </FieldRow>
      <FieldRow label="Height">
        <span className="tabular-nums text-[13px] text-text">
          {formatLength(object.dims.height, unit)}
        </span>
      </FieldRow>
    </Section>
  );
}

function PlacementSection({ object }: { object: PlacedObject }) {
  const unit = useStore((s) => s.prefs.unit);
  const updateObjectTransform = useStore((s) => s.updateObjectTransform);

  const commitPosition = (axis: 0 | 1 | 2, meters: number) => {
    const before = object.transform;
    const position: Vec3 = [...before.position] as Vec3;
    position[axis] = meters;
    updateObjectTransform(
      object.id,
      before,
      { ...before, position },
      `inspector-position-${object.id}-${axis}`,
    );
  };

  const commitRotation = (degrees: number) => {
    const before = object.transform;
    const rotation = yawToQuat((degrees * Math.PI) / 180);
    updateObjectTransform(
      object.id,
      before,
      { ...before, rotation },
      `inspector-rotation-${object.id}`,
    );
  };

  const yawDegrees = normalizeDegrees((yawFromQuat(object.transform.rotation) * 180) / Math.PI);

  return (
    <Section title="Placement">
      <LengthField
        label="X"
        valueMeters={object.transform.position[0]}
        unit={unit}
        onCommit={(v) => commitPosition(0, v)}
      />
      <LengthField
        label="Z"
        valueMeters={object.transform.position[2]}
        unit={unit}
        onCommit={(v) => commitPosition(2, v)}
      />
      {object.mount === 'wall' && (
        <LengthField
          label="Height"
          valueMeters={object.transform.position[1]}
          unit={unit}
          onCommit={(v) => commitPosition(1, v)}
        />
      )}
      <CountField
        label="Rotation °"
        value={Math.round(yawDegrees)}
        min={-359}
        max={359}
        onCommit={commitRotation}
      />
    </Section>
  );
}

function InspectorHeader({ object }: { object: PlacedObject }) {
  const removeObject = useStore((s) => s.removeObject);
  const duplicateObject = useStore((s) => s.duplicateObject);

  return (
    <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
      <span className="truncate text-[13px] font-medium text-text" title={object.name}>
        {object.name}
      </span>
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          className="rounded-control p-1 text-text-secondary transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
          title="Duplicate (Ctrl+D)"
          aria-label="Duplicate object"
          onClick={() => duplicateObject(object.id)}
        >
          <Copy size={16} strokeWidth={1.5} />
        </button>
        <button
          type="button"
          className="rounded-control p-1 text-text-secondary transition-colors hover:text-danger focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
          title="Delete (Del)"
          aria-label="Delete object"
          onClick={() => removeObject(object.id)}
        >
          <Trash2 size={16} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  );
}

export function Inspector() {
  const selectedId = useStore((s) => s.selection.selectedId);
  const object = useStore((s) => (selectedId ? s.doc.objects[selectedId] : undefined));

  if (!object) return null;

  return (
    <div
      className="absolute right-3 top-14 z-20 w-[300px] rounded-panel border border-border bg-panel"
      style={{ backdropFilter: 'blur(8px)' }}
      data-testid="inspector"
    >
      <InspectorHeader object={object} />
      {object.kind === 'parametric' ? (
        <DimensionsSection object={object} />
      ) : (
        <ReadOnlyDimensionsSection object={object} />
      )}
      <PlacementSection object={object} />
    </div>
  );
}
