// Typed postMessage RPC wrapper around geometry.worker.ts. Exposes a single async
// `parseInWorker(file, format)` call; the worker itself is created lazily and reused across
// calls (Vite's `new Worker(new URL(...), { type: 'module' })` pattern for worker bundling).

export interface ParsedAttributeBuffers {
  position: Float32Array;
  normal: Float32Array | null;
  color: Float32Array | null;
  index: Uint32Array | null;
  /** 3 (rgb) or 4 (rgba); null when there is no color attribute. */
  colorItemSize: number | null;
  /** True only for PLY files with vertices but no face index. */
  isPointCloud: boolean;
  vertexCount: number;
}

export interface GeometryWorkerRequest {
  id: number;
  format: 'ply' | 'stl';
  buffer: ArrayBuffer;
}

export type GeometryWorkerResponse =
  | { id: number; ok: true; buffers: ParsedAttributeBuffers }
  | { id: number; ok: false; error: string };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<
  number,
  { resolve: (buffers: ParsedAttributeBuffers) => void; reject: (err: Error) => void }
>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./geometry.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<GeometryWorkerResponse>) => {
    const msg = event.data;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (msg.ok) {
      entry.resolve(msg.buffers);
    } else {
      entry.reject(new Error(msg.error));
    }
  };
  worker.onerror = (event: ErrorEvent) => {
    // A worker-level error (e.g. syntax error) has no request id to route to; reject everything
    // in flight so callers don't hang forever.
    for (const [id, entry] of pending) {
      entry.reject(new Error(event.message || 'Geometry worker crashed.'));
      pending.delete(id);
    }
  };
  return worker;
}

/**
 * Parses a PLY or STL ArrayBuffer off the main thread. The buffer is transferred to the worker
 * (it becomes unusable on the caller's side after this call) and the resulting attribute arrays
 * are transferred back.
 */
export function parseInWorker(
  buffer: ArrayBuffer,
  format: 'ply' | 'stl',
): Promise<ParsedAttributeBuffers> {
  const w = getWorker();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    const request: GeometryWorkerRequest = { id, format, buffer };
    w.postMessage(request, [buffer]);
  });
}

/** Terminates the shared worker. Intended for test teardown; production code never needs this. */
export function terminateGeometryWorker(): void {
  worker?.terminate();
  worker = null;
  pending.clear();
}
