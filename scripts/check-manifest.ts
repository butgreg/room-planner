// P5 verify-gate script (see the plan's Verification section, "check-manifest (from P5)", and
// its scripts/ directory entry: "assert GLB bbox ≈ manifest dims within 2%").
//
// For every CuratedLibraryEntry in src/library/manifest.ts's CURATED_LIBRARY: loads the REAL
// src/library/glb/<id>.glb bytes straight off disk (plain Node fs, never the app's Vite-resolved
// glbPath), parses them with three-stdlib's GLTFLoader, computes the actual THREE.Box3 bounding
// box via `Box3().setFromObject()`, and asserts every axis (width/depth/height) is within 2% of
// the manifest's recorded `dims`. Prints a clear per-entry PASS/FAIL line and exits non-zero (with
// a summary of every mismatch: entry, axis, expected vs actual, percent drift) on any failure -
// console-output-and-exit-code, matching make-fixtures.ts/make-library.ts's own convention, not a
// vitest `expect` assertion (this is an `npm run` gate script, not a test-framework test).
//
// WHY ESBUILD, NOT A DIRECT `import` OF manifest.ts: CURATED_LIBRARY's `glbPath` fields come from
// Vite-only `?url` asset imports (see manifest.ts's own header comment on why - content-hashed,
// cache-busted URLs via Vite's asset pipeline). A bare `tsx`/Node process cannot resolve those:
// confirmed by hand, a plain `import` of manifest.ts throws `ERR_UNKNOWN_FILE_EXTENSION` for the
// `.glb` specifier. Rather than hand-parse/duplicate the manifest's shape (fragile against future
// entries or field additions), this script bundles manifest.ts with esbuild (already resolved in
// this repo's lockfile, both directly - see package.json - and transitively via vite/tsx/
// playwright) using a tiny plugin that resolves every `*.glb?url` import to a harmless string
// constant (that constant's VALUE is never consulted here - the real bytes are read straight from
// `src/library/glb/<id>.glb` by id below, per this task's "read the file directly... via Node"
// framing), then evaluates the bundled ESM output from a temp file. This is exactly the same
// `?url` -> resolved-path-string semantics Vite itself implements for that import suffix, just
// standing alone outside a running Vite server - so this script tracks manifest.ts's real,
// checked-in shape exactly, with zero duplicated parsing logic to drift out of sync.
//
// GLTFLoader note: curated models have no textures/Draco/KTX2 compression (see make-library.ts's
// header comment - flat MeshStandardMaterial colors only, no maps), so a bare
// `new GLTFLoader().parseAsync(...)` works directly in a plain Node process (confirmed by hand) -
// no self/document/createImageBitmap shims needed, unlike scan/pipeline/ingest.test.ts's GLB path
// (which specifically documents that browser-only image-texture decode requirement for TEXTURED
// GLBs, which is not this script's concern).
//
// Run: `npm run check-manifest` (tsx scripts/check-manifest.ts). Wired into `npm run verify`.

import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import { Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three-stdlib';
import { DIMS_AXES, percentDrift } from '../src/core/dims';
import type { Dims } from '../src/core/types';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const MANIFEST_PATH = path.join(ROOT, 'src/library/manifest.ts');
const GLB_DIR = path.join(ROOT, 'src/library/glb');

/** Per the plan's scripts/ directory entry verbatim: "assert GLB bbox ≈ manifest dims within
 * 2%" - also the exact tolerance `persistence/exportImport.ts` reuses for curated-asset
 * resolution on `.shelves` import (via `core/dims.ts`'s shared `percentDrift`/`DIMS_AXES`, so
 * this number and the per-axis comparison math live in exactly one place). */
const TOLERANCE = 0.02;

interface CuratedLibraryEntryLike {
  id: string;
  label: string;
  category: string;
  dims: Dims;
  glbPath: string;
}

/** Resolves every `<name>.glb?url` import manifest.ts makes to a stub module exporting a plain
 * string - the exact shape a real Vite `?url` import produces, minus content-hashing (irrelevant
 * here since the value itself is never read by this script). */
const glbUrlStubPlugin: esbuild.Plugin = {
  name: 'glb-url-stub',
  setup(build) {
    build.onResolve({ filter: /\.glb\?url$/ }, (args) => {
      const clean = args.path.replace(/\?url$/, '');
      return { path: path.resolve(args.resolveDir, clean), namespace: 'glb-url-stub' };
    });
    build.onLoad({ filter: /.*/, namespace: 'glb-url-stub' }, (args) => ({
      contents: `export default ${JSON.stringify(args.path)};`,
      loader: 'js',
    }));
  },
};

async function loadCuratedLibrary(): Promise<CuratedLibraryEntryLike[]> {
  const result = await esbuild.build({
    entryPoints: [MANIFEST_PATH],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    plugins: [glbUrlStubPlugin],
  });
  const output = result.outputFiles[0];
  if (!output) throw new Error('esbuild produced no output for src/library/manifest.ts.');

  // Evaluated from a real temp file (not a data: URI) so Node's ESM loader gives it a normal
  // file:// module identity - simplest way to get a clean dynamic `import()` of freshly-bundled
  // code without touching this process's own module cache.
  const tmpFile = path.join(os.tmpdir(), `shelves-check-manifest-${process.pid}-${Date.now()}.mjs`);
  writeFileSync(tmpFile, output.text);
  try {
    const mod = (await import(pathToFileURL(tmpFile).href)) as {
      CURATED_LIBRARY: CuratedLibraryEntryLike[];
    };
    return mod.CURATED_LIBRARY;
  } finally {
    unlinkSync(tmpFile);
  }
}

async function loadGlbBoundingDims(id: string): Promise<Dims> {
  const glbPath = path.join(GLB_DIR, `${id}.glb`);
  const buf = readFileSync(glbPath);
  const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const gltf = await new GLTFLoader().parseAsync(arrayBuffer, '');
  const size = new Box3().setFromObject(gltf.scene).getSize(new Vector3());
  return { width: size.x, depth: size.z, height: size.y };
}

const AXES = DIMS_AXES;

async function main(): Promise<void> {
  const entries = await loadCuratedLibrary();
  if (entries.length === 0) {
    throw new Error('CURATED_LIBRARY is empty - nothing to check.');
  }

  console.log(
    `check-manifest: checking ${entries.length} curated library entries against their .glb bboxes (tolerance ${(TOLERANCE * 100).toFixed(0)}%):`,
  );

  let failureCount = 0;
  for (const entry of entries) {
    let actual: Dims;
    try {
      actual = await loadGlbBoundingDims(entry.id);
    } catch (err) {
      failureCount++;
      console.error(
        `  FAIL ${entry.id}: could not load/parse src/library/glb/${entry.id}.glb - ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      continue;
    }

    const axisFailures: string[] = [];
    for (const axis of AXES) {
      const expected = entry.dims[axis];
      const drift = percentDrift(expected, actual[axis]);
      if (drift > TOLERANCE) {
        axisFailures.push(
          `${axis}: manifest=${expected.toFixed(4)}m actual=${actual[axis].toFixed(4)}m drift=${(drift * 100).toFixed(2)}%`,
        );
      }
    }

    if (axisFailures.length > 0) {
      failureCount += axisFailures.length;
      console.error(`  FAIL ${entry.id}:`);
      for (const line of axisFailures) console.error(`         ${line}`);
    } else {
      console.log(
        `  OK   ${entry.id.padEnd(14)} width=${actual.width.toFixed(3)} depth=${actual.depth.toFixed(3)} height=${actual.height.toFixed(3)}`,
      );
    }
  }

  if (failureCount > 0) {
    console.error(
      `\ncheck-manifest: ${failureCount} mismatch(es) found across the curated library.`,
    );
    process.exit(1);
  }

  console.log(
    `\ncheck-manifest: all ${entries.length} entries within ${(TOLERANCE * 100).toFixed(0)}% tolerance.`,
  );
}

main().catch((err) => {
  console.error('check-manifest: unexpected error');
  console.error(err);
  process.exit(1);
});
