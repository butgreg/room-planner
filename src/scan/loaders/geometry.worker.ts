// Dedicated Web Worker for PLY/STL parsing. three-stdlib's PLYLoader/STLLoader operate purely on
// ArrayBuffers/strings and touch no DOM APIs, so they are worker-safe as-is. This worker parses,
// extracts typed-array attribute buffers, and posts them back as transferables (zero-copy).
//
// Protocol: see workerClient.ts for the typed RPC wrapper both sides agree on.

import { PLYLoader, STLLoader } from 'three-stdlib';
import type {
  GeometryWorkerRequest,
  GeometryWorkerResponse,
  ParsedAttributeBuffers,
} from './workerClient';

const plyLoader = new PLYLoader();
const stlLoader = new STLLoader();

self.onmessage = (event: MessageEvent<GeometryWorkerRequest>) => {
  const { id, format, buffer } = event.data;
  try {
    const geometry = format === 'ply' ? plyLoader.parse(buffer) : stlLoader.parse(buffer);

    const position = geometry.getAttribute('position');
    if (!position) {
      throw new Error('Parsed geometry has no position attribute.');
    }
    const normalAttr = geometry.getAttribute('normal');
    const colorAttr = geometry.getAttribute('color');
    const index = geometry.getIndex();

    const positionArray = toFloat32(position.array);
    const normalArray = normalAttr ? toFloat32(normalAttr.array) : null;
    const colorArray = colorAttr ? toFloat32(colorAttr.array) : null;
    const indexArray = index ? toUint32(index.array) : null;

    // isPointCloud only applies to PLY: an STL always has faces (it is a triangle-soup format by
    // definition), so this signal is meaningless there and left false.
    const isPointCloud = format === 'ply' && indexArray === null;

    const buffers: ParsedAttributeBuffers = {
      position: positionArray,
      normal: normalArray,
      color: colorArray,
      index: indexArray,
      colorItemSize: colorAttr?.itemSize ?? null,
      isPointCloud,
      vertexCount: positionArray.length / 3,
    };

    const transferables: Transferable[] = [positionArray.buffer];
    if (normalArray) transferables.push(normalArray.buffer);
    if (colorArray) transferables.push(colorArray.buffer);
    if (indexArray) transferables.push(indexArray.buffer);

    const response: GeometryWorkerResponse = { id, ok: true, buffers };
    (self as unknown as Worker).postMessage(response, transferables);
  } catch (err) {
    const response: GeometryWorkerResponse = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    (self as unknown as Worker).postMessage(response);
  }
};

function toFloat32(arr: ArrayLike<number>): Float32Array {
  return arr instanceof Float32Array ? arr : new Float32Array(arr);
}

function toUint32(arr: ArrayLike<number>): Uint32Array {
  return arr instanceof Uint32Array ? arr : new Uint32Array(arr);
}
