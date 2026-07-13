// Format sniffing by magic bytes. File extensions lie (a Scaniverse export renamed .ply, an
// ASCII STL saved with no extension, etc.) so extension is never the primary signal here - it is
// only used as a last-resort tiebreak when the bytes are genuinely ambiguous.

import type { ScanFormat } from '@/core/types';

export type DetectedFormat = 'glb' | 'ply' | 'stl-binary' | 'stl-ascii';

export interface DetectResult {
  format: DetectedFormat;
  /** Best-guess ScanFormat; ply resolves to ply-mesh vs ply-points only after parsing. */
  scanFormat: Exclude<ScanFormat, 'ply-points'> | 'ply-mesh';
}

const GLTF_MAGIC = 0x46546c67; // "glTF" little-endian uint32

function readUint32LE(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

/**
 * Reads the minimal byte window needed to classify the file, then applies each format's magic
 * signature in order. Throws if none match.
 */
export async function detectFormat(file: Blob): Promise<DetectResult> {
  // 80 (STL header) + 4 (facet count) is the largest fixed prefix we need; read a bit more to
  // also cover "solid"/"ply\n" text signatures comfortably.
  const headerSize = Math.min(file.size, 132);
  const header = await file.slice(0, headerSize).arrayBuffer();
  const bytes = new Uint8Array(header);
  const view = new DataView(header);

  // glTF binary: first 4 bytes are the magic "glTF" (0x46546C67).
  if (bytes.length >= 4 && readUint32LE(view, 0) === GLTF_MAGIC) {
    return { format: 'glb', scanFormat: 'glb' };
  }

  // PLY: files begin with the literal magic line "ply\n" (or "ply\r\n").
  if (startsWithAscii(bytes, 'ply')) {
    return { format: 'ply', scanFormat: 'ply-mesh' };
  }

  // ASCII STL: begins with "solid" and (unlike a bare "solid" prefix used by some other formats)
  // contains a "facet" keyword somewhere - we only have a short header window, so treat the
  // presence of "solid" here as sufficient; loaders/geometry.worker.ts's STLLoader itself is
  // tolerant of ASCII vs binary and will throw on true garbage.
  if (startsWithAscii(bytes, 'solid')) {
    return { format: 'stl-ascii', scanFormat: 'stl' };
  }

  // Binary STL: 80-byte header + 4-byte facet count (uint32 LE), and the file size must equal
  // 80 + 4 + 50 * facetCount exactly (50 bytes/facet: 12 floats + 2-byte attribute count).
  if (file.size >= 84) {
    const facetCount = readUint32LE(view, 80);
    const expectedSize = 80 + 4 + 50 * facetCount;
    if (expectedSize === file.size) {
      return { format: 'stl-binary', scanFormat: 'stl' };
    }
  }

  throw new Error('Unrecognized scan file format: no matching magic bytes for glb/ply/stl.');
}

function startsWithAscii(bytes: Uint8Array, needle: string): boolean {
  if (bytes.length < needle.length) return false;
  for (let i = 0; i < needle.length; i++) {
    if (bytes[i] !== needle.charCodeAt(i)) return false;
  }
  return true;
}
