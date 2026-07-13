// Deterministic curated-library generator (see the plan's "Curated library - script-generated,
// and that is a quality decision" section). Produces ~10 stylized low-poly furniture models as
// standalone binary .glb files under src/library/glb/, plus the typed src/library/manifest.ts
// that describes them - both are committed, real output, not build-time-only artifacts.
//
// Why generated instead of sourced from a free-model pack: dimensional exactness is the
// product's core promise, and only generated models make it machine-enforceable. Each model's
// `dims` in the manifest is read directly off its own THREE.Box3 bounding box computed from the
// exact same composed geometry that gets exported to .glb, so the two can never drift apart -
// there is nothing to "eyeball". scripts/check-manifest.ts re-parses every .glb at the
// `npm run verify` gate and re-asserts this within a small tolerance, which only catches a
// regression in this script (or a hand-edit of the generated manifest, which is why it is
// marked auto-generated - do not hand-edit it).
//
// Composition follows the same convention as src/parametric/defs/*.ts: every model is built by
// combining src/parametric/geo.ts's box()/panel() BufferGeometry primitives (width=x, depth=z,
// height=y, translation baked in) into a THREE.Group, floor-seated at y=0. Materials here are
// simple flat-colored MeshStandardMaterial instances, one distinct palette per model - this is
// furniture, not scan geometry, so normal PBR lighting (not the scan's unlit policy) is correct
// (see CLAUDE.md's material-policy invariant).
//
// Determinism: no Math.random, no Date.now, no wall-clock or object/map iteration order
// dependence - every dimension below is a closed-form expression of a small set of named
// constants per model, and the one place that varies book widths/heights on the bookshelf uses
// an index-derived formula, not randomness. Two consecutive runs must produce byte-identical
// .glb and manifest.ts output.
//
// Run: `npm run library` (tsx scripts/make-library.ts).

import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Box3, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { GLTFExporter } from 'three-stdlib';
import type { Dims, ParametricCategory } from '../src/core/types';
import { box, panel } from '../src/parametric/geo';

// ---------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------

function mat(color: number, roughness: number, metalness = 0): MeshStandardMaterial {
  return new MeshStandardMaterial({ color, roughness, metalness });
}

/** Snap to 1/100 mm - strips binary-float noise from translate() arithmetic without hiding any
 * real dimension (this is a display/storage rounding, never a geometry rounding: the .glb keeps
 * full float precision, only the manifest's `dims` numbers are snapped). */
function round(n: number): number {
  return Math.round(n * 1e5) / 1e5;
}

// ---------------------------------------------------------------------------------------
// Model builders - one function per curated piece. Each returns a Group seated at y=0 (the
// same floor-origin convention parametric/defs/*.ts uses), sized so its natural THREE.Box3
// bounding box lands close to the named target dimensions in its local block of constants
// (exact numbers are read off the real bbox afterward, never hand-copied into the manifest).
// ---------------------------------------------------------------------------------------

function buildSofa(): Group {
  const W = 2.0;
  const D = 0.95;
  const H = 0.85;
  const legH = 0.08;
  const armW = 0.16;
  const armTopY = 0.62;
  const seatH = 0.28;
  const backT = 0.22;

  const legMat = mat(0x2b2b2b, 0.6, 0.1);
  const bodyMat = mat(0x5b6f8a, 0.85);

  const group = new Group();
  group.name = 'sofa';

  const legInsetX = W / 2 - 0.08;
  const legInsetZ = D / 2 - 0.08;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      group.add(
        new Mesh(box(0.05, 0.05, legH, [sx * legInsetX, legH / 2, sz * legInsetZ]), legMat),
      );
    }
  }

  group.add(new Mesh(box(W - 2 * armW, D - 0.08, seatH, [0, legH + seatH / 2, 0.02]), bodyMat));

  group.add(
    new Mesh(
      panel(W - 2 * armW, backT, H - legH, [0, legH + (H - legH) / 2, -D / 2 + backT / 2]),
      bodyMat,
    ),
  );

  for (const sx of [-1, 1]) {
    group.add(
      new Mesh(
        box(armW, D, armTopY - legH, [sx * (W / 2 - armW / 2), legH + (armTopY - legH) / 2, 0]),
        bodyMat,
      ),
    );
  }

  return group;
}

function buildBed(): Group {
  const W = 1.6;
  const D = 2.1;
  const H = 0.95;
  const headboardT = 0.08;
  const frameH = 0.25;
  const mattressH = 0.25;

  const frameMat = mat(0x6b4a35, 0.75);
  const mattressMat = mat(0xf1ede3, 0.9);
  const pillowMat = mat(0xdcd3c3, 0.9);

  const group = new Group();
  group.name = 'bed';

  group.add(new Mesh(panel(W, headboardT, H, [0, H / 2, -D / 2 + headboardT / 2]), frameMat));
  group.add(new Mesh(panel(W, D - headboardT, frameH, [0, frameH / 2, headboardT / 2]), frameMat));
  group.add(
    new Mesh(
      box(W - 0.06, D - headboardT - 0.06, mattressH, [
        0,
        frameH + mattressH / 2,
        headboardT / 2 - 0.03,
      ]),
      mattressMat,
    ),
  );

  const pillowW = 0.55;
  const pillowD = 0.38;
  const pillowH = 0.14;
  for (const sx of [-1, 1]) {
    group.add(
      new Mesh(
        box(pillowW, pillowD, pillowH, [
          sx * (pillowW / 2 + 0.03),
          frameH + mattressH + pillowH / 2,
          -D / 2 + headboardT + pillowD / 2 + 0.03,
        ]),
        pillowMat,
      ),
    );
  }

  return group;
}

function buildChair(): Group {
  const W = 0.45;
  const D = 0.5;
  const H = 0.9;
  const seatH = 0.45;

  const legMat = mat(0x3a2c22, 0.7);
  const bodyMat = mat(0xb5563c, 0.8);

  const group = new Group();
  group.name = 'chair';

  const legInsetX = W / 2 - 0.025;
  const legInsetZ = D / 2 - 0.025;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      group.add(
        new Mesh(box(0.04, 0.04, seatH, [sx * legInsetX, seatH / 2, sz * legInsetZ]), legMat),
      );
    }
  }

  group.add(new Mesh(panel(W, D, 0.04, [0, seatH + 0.02, 0]), bodyMat));
  group.add(
    new Mesh(panel(W, 0.04, H - seatH, [0, seatH + (H - seatH) / 2, -D / 2 + 0.02]), bodyMat),
  );

  return group;
}

function buildDesk(): Group {
  const W = 1.2;
  const D = 0.6;
  const H = 0.75;
  const topT = 0.04;

  const legMat = mat(0x4b4f52, 0.4, 0.6);
  const topMat = mat(0xd8c39a, 0.6);
  const drawerMat = mat(0xcab588, 0.6);

  const group = new Group();
  group.name = 'desk';

  group.add(new Mesh(panel(W, D, topT, [0, H - topT / 2, 0]), topMat));

  const legInsetX = W / 2 - 0.03;
  const legInsetZ = D / 2 - 0.03;
  const legH = H - topT;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      group.add(
        new Mesh(box(0.05, 0.05, legH, [sx * legInsetX, legH / 2, sz * legInsetZ]), legMat),
      );
    }
  }

  group.add(new Mesh(box(0.35, D - 0.06, 0.14, [W / 2 - 0.28, H - topT - 0.09, 0]), drawerMat));

  return group;
}

function buildDresser(): Group {
  const W = 1.0;
  const D = 0.5;
  const H = 0.85;

  const carcassMat = mat(0x5c4432, 0.7);
  const drawerMat = mat(0x6e5340, 0.6);
  const pullMat = mat(0x201f1d, 0.4, 0.7);

  const group = new Group();
  group.name = 'dresser';

  group.add(new Mesh(box(W, D, H, [0, H / 2, 0]), carcassMat));

  const drawerH = 0.22;
  const gap = 0.03;
  const frontZ = D / 2 + 0.001;
  const rows = [H - gap - drawerH / 2, H - 2 * gap - drawerH * 1.5, H - 3 * gap - drawerH * 2.5];
  for (const cy of rows) {
    group.add(new Mesh(panel(W - 0.1, 0.02, drawerH - gap, [0, cy, frontZ]), drawerMat));
    group.add(new Mesh(box(0.06, 0.02, 0.02, [0, cy, frontZ + 0.015]), pullMat));
  }

  return group;
}

function buildNightstand(): Group {
  const W = 0.45;
  const D = 0.4;
  const H = 0.55;
  const legH = 0.06;

  const legMat = mat(0x3a2c22, 0.7);
  const bodyMat = mat(0xb98d5e, 0.65);
  const drawerMat = mat(0xa77c50, 0.6);
  const pullMat = mat(0x201f1d, 0.4, 0.7);

  const group = new Group();
  group.name = 'nightstand';

  const legInsetX = W / 2 - 0.02;
  const legInsetZ = D / 2 - 0.02;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      group.add(
        new Mesh(box(0.03, 0.03, legH, [sx * legInsetX, legH / 2, sz * legInsetZ]), legMat),
      );
    }
  }

  const bodyH = H - legH;
  group.add(new Mesh(box(W, D, bodyH, [0, legH + bodyH / 2, 0]), bodyMat));

  const drawerCY = legH + bodyH - 0.09;
  group.add(new Mesh(panel(W - 0.06, 0.02, 0.14, [0, drawerCY, D / 2 + 0.001]), drawerMat));
  group.add(new Mesh(box(0.05, 0.02, 0.02, [0, drawerCY, D / 2 + 0.016]), pullMat));

  return group;
}

function buildBookshelf(): Group {
  const W = 0.8;
  const D = 0.3;
  const H = 1.8;
  const sideT = 0.02;
  const backT = 0.01;
  const shelfT = 0.02;
  const shelfCount = 5;

  const frameMat = mat(0x5c4432, 0.7);
  const bookColors = [0xc0483c, 0x3f7d5c, 0xd8a13a, 0x3a6ea5, 0x8a4fae, 0xd9d9d3];
  // One material instance per color, reused by index (not re-created per book) - keeps the
  // exported .glb's material table small instead of one duplicate entry per book mesh.
  const bookMats = bookColors.map((c) => mat(c, 0.8));

  const group = new Group();
  group.name = 'bookshelf';

  for (const sx of [-1, 1]) {
    group.add(new Mesh(panel(sideT, D, H, [sx * (W / 2 - sideT / 2), H / 2, 0]), frameMat));
  }
  group.add(new Mesh(panel(W - 2 * sideT, backT, H, [0, H / 2, -D / 2 + backT / 2]), frameMat));

  const shelfWidth = W - 2 * sideT;
  const shelfYs: number[] = [];
  for (let i = 0; i < shelfCount; i++) {
    const y = (i / (shelfCount - 1)) * (H - shelfT) + shelfT / 2;
    shelfYs.push(y);
    group.add(new Mesh(panel(shelfWidth, D - backT, shelfT, [0, y, backT / 2]), frameMat));
  }

  // Books on the interior shelves, deterministic size variation from the running index (no
  // randomness) so the rows read as an irregular, lived-in shelf rather than a uniform grid.
  let colorIdx = 0;
  for (let s = 1; s < shelfCount - 1; s++) {
    const shelfTopY = (shelfYs[s] ?? 0) + shelfT / 2;
    const bookD = D - backT - 0.06;
    let x = -shelfWidth / 2 + 0.02;
    while (x < shelfWidth / 2 - 0.04) {
      const bookW = 0.03 + ((colorIdx * 7) % 3) * 0.01;
      const bookH = 0.18 + ((colorIdx * 5) % 4) * 0.02;
      const bookMat = bookMats[colorIdx % bookMats.length] ?? frameMat;
      group.add(
        new Mesh(
          box(bookW, bookD, bookH, [x + bookW / 2, shelfTopY + bookH / 2, backT / 2]),
          bookMat,
        ),
      );
      x += bookW + 0.005;
      colorIdx++;
    }
  }

  return group;
}

function buildArmchair(): Group {
  const W = 0.85;
  const D = 0.85;
  const H = 0.9;
  const legH = 0.1;
  const armW = 0.2;
  const armTopY = 0.55;
  const seatH = 0.3;
  const backT = 0.25;

  const legMat = mat(0x2b2b2b, 0.6, 0.1);
  const bodyMat = mat(0xc9922f, 0.85);

  const group = new Group();
  group.name = 'armchair';

  const legInsetX = W / 2 - 0.08;
  const legInsetZ = D / 2 - 0.08;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      group.add(
        new Mesh(box(0.06, 0.06, legH, [sx * legInsetX, legH / 2, sz * legInsetZ]), legMat),
      );
    }
  }

  group.add(new Mesh(box(W - 2 * armW, D - 0.1, seatH, [0, legH + seatH / 2, 0.02]), bodyMat));
  group.add(
    new Mesh(
      panel(W - 2 * armW, backT, H - legH, [0, legH + (H - legH) / 2, -D / 2 + backT / 2]),
      bodyMat,
    ),
  );

  for (const sx of [-1, 1]) {
    group.add(
      new Mesh(
        box(armW, D, armTopY - legH, [sx * (W / 2 - armW / 2), legH + (armTopY - legH) / 2, 0]),
        bodyMat,
      ),
    );
  }

  return group;
}

function buildCoffeeTable(): Group {
  const W = 1.1;
  const D = 0.55;
  const H = 0.4;
  const topT = 0.04;

  const topMat = mat(0xcbb08a, 0.55);
  const legMat = mat(0x2e2f31, 0.4, 0.6);
  const shelfMat = mat(0xb79b73, 0.6);

  const group = new Group();
  group.name = 'coffeeTable';

  group.add(new Mesh(panel(W, D, topT, [0, H - topT / 2, 0]), topMat));

  const legInsetX = W / 2 - 0.03;
  const legInsetZ = D / 2 - 0.03;
  const legH = H - topT;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      group.add(
        new Mesh(box(0.05, 0.05, legH, [sx * legInsetX, legH / 2, sz * legInsetZ]), legMat),
      );
    }
  }

  group.add(new Mesh(panel(W - 0.15, D - 0.15, 0.02, [0, 0.12, 0]), shelfMat));

  return group;
}

function buildRug(): Group {
  const W = 2.0;
  const D = 1.4;
  const padH = 0.015;
  const patternH = 0.008;

  const padMat = mat(0x9c4b3a, 0.95);
  const patternMat = mat(0xe8dcc8, 0.95);

  const group = new Group();
  group.name = 'rug';

  group.add(new Mesh(panel(W, D, padH, [0, padH / 2, 0]), padMat));
  group.add(new Mesh(panel(W - 0.3, D - 0.3, patternH, [0, padH + patternH / 2, 0]), patternMat));

  return group;
}

// ---------------------------------------------------------------------------------------
// Model registry -> manifest + .glb generation
// ---------------------------------------------------------------------------------------

interface ModelDef {
  id: string;
  label: string;
  category: ParametricCategory;
  build: () => Group;
}

const MODELS: ModelDef[] = [
  { id: 'sofa', label: 'Sofa', category: 'furniture', build: buildSofa },
  { id: 'bed', label: 'Bed', category: 'furniture', build: buildBed },
  { id: 'chair', label: 'Dining Chair', category: 'furniture', build: buildChair },
  { id: 'desk', label: 'Desk', category: 'furniture', build: buildDesk },
  { id: 'dresser', label: 'Dresser', category: 'storage', build: buildDresser },
  { id: 'nightstand', label: 'Nightstand', category: 'storage', build: buildNightstand },
  { id: 'bookshelf', label: 'Bookshelf', category: 'storage', build: buildBookshelf },
  { id: 'armchair', label: 'Armchair', category: 'furniture', build: buildArmchair },
  { id: 'coffeeTable', label: 'Coffee Table', category: 'furniture', build: buildCoffeeTable },
  { id: 'rug', label: 'Rug', category: 'furniture', build: buildRug },
];

interface GeneratedEntry {
  id: string;
  label: string;
  category: ParametricCategory;
  dims: Dims;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIBRARY_DIR = path.resolve(HERE, '../src/library');
const GLB_DIR = path.join(LIBRARY_DIR, 'glb');
const MANIFEST_PATH = path.join(LIBRARY_DIR, 'manifest.ts');

const MANIFEST_HEADER = `// AUTO-GENERATED by scripts/make-library.ts - do not hand-edit. Re-run \`npm run library\` to
// regenerate after changing a model definition in that script.
//
// One entry per stylized low-poly furniture model (see the plan's "Curated library -
// script-generated, and that is a quality decision" section). \`dims\` is read directly off each
// model's THREE.Box3 bounding box at generation time, so it can never drift from the actual
// geometry - scripts/check-manifest.ts re-parses every .glb and re-asserts this at the
// \`npm run verify\` gate.
//
// Where the .glb files live: src/library/glb/, imported below via Vite's \`?url\` asset suffix -
// NOT public/library/glb/. The plan's directory layout explicitly labels this folder "glb/
// (bundled models)", and vite.config.ts already declares \`assetsInclude: ['**/*.glb']\` for
// exactly this purpose. public/ is reserved (per the plan's "Self-hosted static assets in
// public/" list) for third-party binaries referenced by a hardcoded runtime path string outside
// the JS module graph - the Draco/KTX2 decoder .wasm/.js, the studio HDR, the matcap PNG - none
// of which are ever \`import\`ed, only fetched by a fixed URL prefix set once at loader-init time.
// Curated GLBs are the opposite: they are this app's own build output, so importing them through
// Vite's asset pipeline gets content-hashed, cache-busted filenames for free and keeps every
// asset that *is* part of the module graph on one resolution mechanism. Offline capability is
// identical either way - both end up as plain static files copied into dist/ - so there is no
// tradeoff being made here, only a consistency choice.`;

function generateManifestSource(entries: GeneratedEntry[]): string {
  // Sorted alphabetically by id (i.e. by module path) so the generated output already satisfies
  // biome's organizeImports rule and never needs a manual `biome check --write` pass after
  // regeneration - the entries array below keeps its own (unsorted) curation order instead.
  const importLines = [...entries]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((e) => `import ${e.id}Url from './glb/${e.id}.glb?url';`);

  const entryBlocks = entries.map((e) => {
    const dims = `{ width: ${e.dims.width}, depth: ${e.dims.depth}, height: ${e.dims.height} }`;
    return [
      '  {',
      `    id: '${e.id}',`,
      `    label: '${e.label}',`,
      `    category: '${e.category}',`,
      `    dims: ${dims},`,
      `    glbPath: ${e.id}Url,`,
      '  },',
    ].join('\n');
  });

  return `${MANIFEST_HEADER}

import type { Dims, ParametricCategory } from '@/core/types';
${importLines.join('\n')}

export interface CuratedLibraryEntry {
  /** Stable id; matches the .glb filename (minus extension) and AssetRef's
   * \`{ source: 'curated', id }\`. */
  id: string;
  /** Display label shown in the catalog drawer. */
  label: string;
  /** Reuses core/types.ts's ParametricCategory - curated items map cleanly onto the same
   * taxonomy the parametric catalog already uses, so one set of category tabs covers both. */
  category: ParametricCategory;
  /** Authoritative real-world dimensions in meters (width=x, depth=z, height=y). Sourced from
   * this model's actual generated-geometry bounding box - see the module header above. */
  dims: Dims;
  /** Vite-resolved URL to the model's .glb (a build-time \`?url\` asset import - see the module
   * header above for why these are bundled from src/library/glb/ rather than served from
   * public/). */
  glbPath: string;
}

export const CURATED_LIBRARY: CuratedLibraryEntry[] = [
${entryBlocks.join('\n')}
];
`;
}

async function main(): Promise<void> {
  if (!existsSync(GLB_DIR)) mkdirSync(GLB_DIR, { recursive: true });

  const exporter = new GLTFExporter();
  const entries: GeneratedEntry[] = [];

  console.log('Generating curated library models:');
  for (const modelDef of MODELS) {
    const group = modelDef.build();

    const bbox = new Box3().setFromObject(group);
    const size = new Vector3();
    bbox.getSize(size);
    const dims: Dims = {
      width: round(size.x),
      depth: round(size.z),
      height: round(size.y),
    };

    const result = await exporter.parseAsync(group, { binary: true, forceIndices: true });
    if (!(result instanceof ArrayBuffer)) {
      throw new Error(`Expected binary (ArrayBuffer) GLTFExporter output for "${modelDef.id}"`);
    }

    const outPath = path.join(GLB_DIR, `${modelDef.id}.glb`);
    writeFileSync(outPath, Buffer.from(result));

    entries.push({ id: modelDef.id, label: modelDef.label, category: modelDef.category, dims });

    const dimsLabel = `${dims.width.toFixed(3)} x ${dims.depth.toFixed(3)} x ${dims.height.toFixed(3)} m`;
    console.log(
      `  ${modelDef.id.padEnd(14)} ${dimsLabel.padEnd(24)} ${statSync(outPath).size} bytes`,
    );
  }

  writeFileSync(MANIFEST_PATH, generateManifestSource(entries));
  console.log(`\nWrote manifest: ${path.relative(path.resolve(HERE, '..'), MANIFEST_PATH)}`);
}

main();
