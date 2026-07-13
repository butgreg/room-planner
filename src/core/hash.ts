// Content-addressing hash used across every ingestion pipeline (scan uploads in
// scan/pipeline/ingest.ts, furniture uploads in library/importUpload.ts). One implementation so
// asset hashes are guaranteed to agree regardless of which pipeline produced them.

export async function sha256Hex(file: File | Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
