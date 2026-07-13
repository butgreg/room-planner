// Staged progress UI shown while a scan is being ingested. Reads scanLoad.progress from the
// store (whatever shape scan/pipeline/ingest.ts's IngestProgressCallback reports): a real
// fraction for 'read'/'decimate'/'bvh', an indeterminate bar for 'parse'/'normalize'.

import { useStore } from '@/state/store';

const STAGE_LABEL: Record<string, string> = {
  read: 'Reading file',
  parse: 'Parsing geometry',
  normalize: 'Normalizing scan',
  decimate: 'Simplifying mesh',
  bvh: 'Building interaction index',
};

export function LoadingOverlay() {
  const status = useStore((s) => s.scanLoad.status);
  const progress = useStore((s) => s.scanLoad.progress);

  if (status !== 'loading') return null;

  const stage = progress?.stage ?? 'read';
  const label = STAGE_LABEL[stage] ?? stage;
  const fraction = progress?.fraction ?? null;
  const isDeterminate = fraction !== null;

  return (
    <div
      className="absolute inset-0 z-20 flex items-center justify-center bg-canvas/60"
      data-testid="loading-overlay"
    >
      <div
        className="flex w-[320px] flex-col gap-3 rounded-panel border border-border bg-panel px-6 py-5"
        style={{ backdropFilter: 'blur(8px)' }}
      >
        <div className="flex items-center justify-between text-[13px] text-text">
          <span>{label}</span>
          {isDeterminate && (
            <span className="tabular-nums text-text-secondary">{Math.round(fraction * 100)}%</span>
          )}
        </div>
        <div className="h-1 w-full overflow-hidden rounded-control bg-border">
          {isDeterminate ? (
            <div
              className="h-full rounded-control bg-accent transition-[width]"
              style={{ width: `${Math.round(fraction * 100)}%` }}
            />
          ) : (
            <div className="h-full w-1/3 animate-[loading-indeterminate_1.1s_ease-in-out_infinite] rounded-control bg-accent" />
          )}
        </div>
      </div>
      <style>{`
        @keyframes loading-indeterminate {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(300%); }
        }
      `}</style>
    </div>
  );
}
