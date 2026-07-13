// Lazily-initialized GLTFLoader singleton, wired with self-hosted Draco/KTX2/meshopt decoders.
//
// KTX2Loader.detectSupport(renderer) needs a *live* WebGLRenderer, which only exists once r3f has
// mounted a Canvas - so this module cannot fully initialize at import time. Callers that have
// renderer access (a component inside <Canvas>) must call `initKtx2Support(gl)` once; everything
// else (parseAsync) works immediately using Draco + meshopt, and KTX2 textures simply fail to
// decode until initKtx2Support has run (acceptable: KTX2 is optional compressed-texture support,
// not required for a GLB to load).

import type { WebGLRenderer } from 'three';
import type { GLTF } from 'three-stdlib';
import { DRACOLoader, GLTFLoader, KTX2Loader, MeshoptDecoder } from 'three-stdlib';

const DRACO_DECODER_PATH = '/decoders/draco/';
const BASIS_TRANSCODER_PATH = '/decoders/basis/';

let loader: GLTFLoader | null = null;
let ktx2Loader: KTX2Loader | null = null;
let ktx2SupportInitialized = false;

function getLoader(): GLTFLoader {
  if (loader) return loader;

  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath(DRACO_DECODER_PATH);

  ktx2Loader = new KTX2Loader();
  ktx2Loader.setTranscoderPath(BASIS_TRANSCODER_PATH);

  loader = new GLTFLoader();
  loader.setDRACOLoader(dracoLoader);
  loader.setKTX2Loader(ktx2Loader);
  loader.setMeshoptDecoder(MeshoptDecoder);

  return loader;
}

/**
 * Must be called once with the live r3f renderer (`useThree(s => s.gl)`) before any GLB
 * containing KTX2/Basis-compressed textures is parsed. Safe to call multiple times; idempotent.
 */
export function initKtx2Support(renderer: WebGLRenderer): void {
  getLoader(); // ensure ktx2Loader exists
  if (ktx2SupportInitialized || !ktx2Loader) return;
  ktx2Loader.detectSupport(renderer);
  ktx2SupportInitialized = true;
}

export async function parseGlb(buffer: ArrayBuffer): Promise<GLTF> {
  const gltfLoader = getLoader();
  return gltfLoader.parseAsync(buffer, '');
}
