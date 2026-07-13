// Full-canvas centered drop zone shown when there is no scan loaded. Wires real HTML5
// drag-and-drop plus a hidden file input, both routing through the store's loadScan action
// (which is the only caller of scan/pipeline's ingestScanFile in the UI layer).

import { UploadCloud } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectMeta } from '@/core/types';
import { listProjects } from '@/persistence/projects';
import { useStore } from '@/state/store';

function RecentProjects() {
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

  if (!projects || projects.length === 0) return null;

  return (
    <div className="flex w-[360px] flex-col gap-1.5" data-testid="recent-projects">
      <h2 className="px-0.5 text-[11px] font-medium uppercase tracking-wide text-text-secondary">
        Recent projects
      </h2>
      <div className="flex flex-col gap-1">
        {projects.slice(0, 5).map((p) => (
          <button
            key={p.id}
            type="button"
            className="flex w-full items-center justify-between gap-2 rounded-panel border border-border bg-panel px-3 py-2 text-left transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
            style={{ backdropFilter: 'blur(8px)' }}
            data-testid="recent-project-item"
            onClick={() => void openProject(p.id)}
          >
            <span className="truncate text-[13px] text-text">{p.name}</span>
            <span className="shrink-0 text-[11px] text-text-secondary">
              {new Date(p.updatedAt).toLocaleDateString()}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function EmptyState() {
  const loadScan = useStore((s) => s.loadScan);
  const [isDragOver, setIsDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFile = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      void loadScan(file);
    },
    [loadScan],
  );

  return (
    <section
      aria-label="Drop a room scan file here"
      className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-6"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setIsDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        handleFile(e.dataTransfer.files[0]);
      }}
      data-testid="empty-state"
    >
      <div
        className={`flex w-[360px] flex-col items-center gap-4 rounded-panel border border-dashed px-8 py-12 text-center transition-colors ${
          isDragOver ? 'border-accent bg-accent/10' : 'border-border bg-panel'
        }`}
        style={{ backdropFilter: 'blur(8px)' }}
      >
        <UploadCloud
          size={32}
          className={isDragOver ? 'text-accent' : 'text-text-secondary'}
          strokeWidth={1.5}
        />
        <p className="text-text">
          Drop a room scan
          <br />
          <span className="text-text-secondary">GLB, PLY, or STL</span>
        </p>
        <button
          type="button"
          className="rounded-control bg-accent px-4 py-1.5 text-[13px] text-white transition-opacity hover:opacity-90"
          onClick={() => inputRef.current?.click()}
        >
          Browse
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".glb,.ply,.stl,model/gltf-binary"
          className="hidden"
          data-testid="scan-file-input"
          onChange={(e) => {
            handleFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>

      <RecentProjects />
    </section>
  );
}
