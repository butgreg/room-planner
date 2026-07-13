// Catalog thumbnail rendering (the plan's "Thumbnails rendered at runtime into idb cache" -
// see `persistence/thumbs.ts`'s header for the shared cache-key scheme). On a cache hit, this is
// just an idb read; on a miss, it renders one offscreen 256x256 frame of the asset's template
// clone into a hidden, lazily-created `<canvas>` + `WebGLRenderer`, persists the result, and
// returns it.
//
// Returns a data URL (not an object URL) specifically so callers (the catalog's `<img>` tags)
// never have to manage `URL.revokeObjectURL` lifecycle - see the P5 task brief's rationale.
//
// TODO(follow-up): the plan describes "one per idle frame" throttling for a large catalog: this
// implementation renders synchronously on first request instead, which is acceptable for this
// phase's catalog size (~10 curated + however many uploads) but should move to a
// `requestIdleCallback`-scheduled queue (gated off under `?e2e=1`, matching the plan's test-mode
// seam) if the catalog grows large enough to make many concurrent first-renders janky.

import type { Group } from 'three';
import {
  AmbientLight,
  Box3,
  DirectionalLight,
  NeutralToneMapping,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import type { AssetRef, Dims } from '@/core/types';
import { getThumbnail, putThumbnail } from '@/persistence/thumbs';
import { acquireAsset, cacheKeyForAssetRef, releaseAsset } from './assets';

const THUMB_SIZE = 256;

let renderer: WebGLRenderer | null = null;

function getOffscreenRenderer(): WebGLRenderer {
  if (renderer) return renderer;
  const canvas = document.createElement('canvas');
  canvas.width = THUMB_SIZE;
  canvas.height = THUMB_SIZE;
  renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(THUMB_SIZE, THUMB_SIZE, false);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  return renderer;
}

/** Frames `group` (whose real-world footprint is `dims`) in a 3/4-view camera and renders one
 * frame into `gl`'s canvas. Lighting mirrors `scene/Lights.tsx`'s hemisphere + directional setup
 * so thumbnails read consistently with the main viewport. */
function renderThumbnailFrame(gl: WebGLRenderer, group: Group, dims: Dims): void {
  const scene = new Scene();
  scene.add(new AmbientLight('#ffffff', 0.7));
  const key = new DirectionalLight('#ffffff', 0.9);
  key.position.set(4, 8, 3);
  scene.add(key);
  scene.add(group);

  const center = new Vector3(dims.width / 2, dims.height / 2, dims.depth / 2);
  const box = new Box3().setFromObject(group);
  box.getCenter(center);
  const radius = Math.max(box.getSize(new Vector3()).length() / 2, 0.05);

  const camera = new PerspectiveCamera(35, 1, 0.01, radius * 20 + 10);
  const dir = new Vector3(1, 0.8, 1).normalize();
  camera.position.copy(center).addScaledVector(dir, radius * 2.6);
  camera.lookAt(center);

  gl.render(scene, camera);
  scene.remove(group);
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('canvas.toBlob produced no blob.'));
    }, 'image/png');
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read thumbnail blob.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Resolves to a data URL for `ref`'s catalog thumbnail, rendering and caching it (in idb, keyed
 * by `cacheKeyForAssetRef`) on first request. Safe to call repeatedly - subsequent calls for the
 * same `ref` are pure idb reads.
 */
export async function getOrRenderThumbnail(ref: AssetRef, dims: Dims): Promise<string> {
  const key = cacheKeyForAssetRef(ref);

  const cached = await getThumbnail(key);
  if (cached) return blobToDataUrl(cached);

  const group = await acquireAsset(ref);
  try {
    const gl = getOffscreenRenderer();
    renderThumbnailFrame(gl, group, dims);
    const blob = await canvasToBlob(gl.domElement as HTMLCanvasElement);
    await putThumbnail(key, blob);
    return blobToDataUrl(blob);
  } finally {
    // The thumbnail render doesn't need to keep holding a live reference to the template.
    releaseAsset(ref);
  }
}
