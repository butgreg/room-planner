// Orchestrates format detection + routing: GLB parses on the main thread (GLTFLoader's own
// Draco/KTX2/meshopt decoders already run in their own workers), PLY/STL parse in the dedicated
// geometry worker. Reports coarse progress via a callback with stages 'read' and 'parse'.

import type { GLTF } from 'three-stdlib';
import { detectFormat } from './detect';
import { parseGlb } from './gltf';
import { type ParsedAttributeBuffers, parseInWorker } from './workerClient';

export type LoadStage = 'read' | 'parse';

export interface LoadProgress {
  stage: LoadStage;
  /** 0-1 fraction complete within the current stage, when known; otherwise indeterminate. */
  fraction: number | null;
}

export type ProgressCallback = (progress: LoadProgress) => void;

export type RawParseResult =
  | { format: 'glb'; fileName: string; gltf: GLTF }
  | { format: 'ply' | 'stl'; fileName: string; buffers: ParsedAttributeBuffers };

/**
 * Reads `file`, sniffs its format from magic bytes, and parses it via the appropriate loader.
 * Does not perform any pipeline hygiene/normalization - see pipeline/ingest.ts for the full
 * File -> ScanInfo orchestration.
 */
export async function loadScanFile(
  file: File,
  onProgress?: ProgressCallback,
): Promise<RawParseResult> {
  onProgress?.({ stage: 'read', fraction: null });
  const detected = await detectFormat(file);
  const buffer = await file.arrayBuffer();
  onProgress?.({ stage: 'read', fraction: 1 });

  onProgress?.({ stage: 'parse', fraction: null });

  if (detected.format === 'glb') {
    const gltf = await parseGlb(buffer);
    onProgress?.({ stage: 'parse', fraction: 1 });
    return { format: 'glb', fileName: file.name, gltf };
  }

  const workerFormat = detected.format === 'ply' ? 'ply' : 'stl';
  const buffers = await parseInWorker(buffer, workerFormat);
  onProgress?.({ stage: 'parse', fraction: 1 });
  return { format: workerFormat, fileName: file.name, buffers };
}
