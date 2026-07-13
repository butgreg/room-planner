# Shelves

A client-only web app for home improvement planning.
Upload a 3D room scan (GLB / PLY / STL, typically exported from an iPhone/iPad LiDAR app like Polycam or Scaniverse), view it interactively, take accurate real-world measurements, and preview furniture placed in the scan.

Furniture comes from three sources: exact-dimension parametric built-ins (shelving, cabinets, countertops, appliances, tables), a curated library of stylized low-poly models, and your own uploaded GLB models.
Everything runs in the browser - there is no backend and no server-state.
Projects are saved to IndexedDB automatically, and a project can be exported to a single portable `.shelves` file and re-imported anywhere.

## Features

- **Scan viewing**: drag-and-drop GLB/PLY/STL loading with automatic unit detection, up-axis correction, floor leveling, decimation for large scans, and BVH-accelerated raycasting.
- **Measurement**: point-to-point measurement with snapping, a calibration tool for correcting scan scale against a known real-world distance, and a level tool.
- **Furniture placement**: parametric furniture (typed dimensions, live regeneration), a curated model library, and your own uploaded models, all placed with wall/object/grid snapping.
- **Undo/redo**, duplicate, delete, and a full keyboard shortcut map (press `?` in the app to see it).
- **Persistence**: autosave to IndexedDB, a project switcher, and `.shelves` export/import for moving a project between machines or sharing it.
- **Polish**: dimension lines, clearance hints, a clipping tool, an x-ray view of the scan, and viewport visual-regression tests.

## Quick start

Requirements: [Node.js](https://nodejs.org/) 20 or later.

```bash
git clone https://github.com/butgreg/room-planner.git
cd room-planner
./setup.sh
npm run dev
```

Then open the printed local URL and drop in a `.glb`/`.ply`/`.stl` room scan (or one of the deterministic fixtures under `fixtures/` if you just want to try the app).

`./setup.sh` installs npm dependencies, installs the Chromium browser Playwright needs for the e2e suite, and runs typecheck/lint/unit tests as a sanity check.
It's safe to re-run at any time.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the Vite dev server. |
| `npm run build` | Type-check and build a production bundle. |
| `npm run preview` | Preview the production build locally. |
| `npm run typecheck` | `tsc -b`, no emit. |
| `npm run lint` / `lint:fix` | Biome check / check with autofix. |
| `npm run test` | Unit/integration tests (Vitest). |
| `npm run test:e2e` | End-to-end tests (Playwright, Chromium only). |
| `npm run fixtures` | Regenerate the deterministic synthetic scan fixtures used by tests. |
| `npm run library` | Regenerate the curated furniture library's `.glb` models and manifest. |
| `npm run check-manifest` | Assert curated model geometry matches its declared dimensions within 2%. |
| `npm run verify` | Everything above (typecheck, lint, test, test:e2e, check-manifest) - the full CI gate. |

## Stack

Vite + React 19 + TypeScript (strict) + [`@react-three/fiber`](https://github.com/pmndrs/react-three-fiber) + [`@react-three/drei`](https://github.com/pmndrs/drei) + [`three-mesh-bvh`](https://github.com/gkjohnson/three-mesh-bvh) + Zustand + [`idb`](https://github.com/jakearchibald/idb) + Tailwind v4.
Biome for lint/format, Vitest for unit tests, Playwright for e2e.
No backend, no router, no server-state library.

## Architecture

The codebase is organized into strict layers so that the highest-regression-risk logic (unit conversion, undo/redo, tool state machines, snapping) stays pure and unit-testable, separate from React/DOM/three.js concerns:

```
src/
├── core/          Pure domain types and unit conversion - the only place mm/cm/in/ft exist.
├── interaction/    Pure tool state machines (select/move, measure, place, calibrate, level).
├── scan/           Scan ingestion pipeline: parsing, unit/orientation heuristics, decimation, BVH.
├── state/          Zustand store, undo/redo command stack, the 60fps "transient" store.
├── scene/          react-three-fiber components (everything inside the <Canvas>).
├── parametric/     Procedural furniture generators (one file per furniture type).
├── library/        Curated furniture library + user-uploaded model handling.
├── persistence/    IndexedDB schema, autosave, project CRUD, .shelves export/import.
├── ui/             DOM chrome (top bar, tool rail, catalog, inspector, dialogs).
└── app/            Top-level composition, global keyboard shortcuts, dev/test seam.
e2e/                Playwright specs and visual-regression goldens.
scripts/            Fixture and curated-library generators, the manifest-dimension checker.
```

`CLAUDE.md` documents the non-negotiable invariants behind this structure (meters everywhere, a single disposal chokepoint for GPU memory, the undo invariant, 60fps discipline during drags, and more) in more depth, along with the full build plan.

## Testing

- **Unit tests** (Vitest) cover the pure layers: unit conversion, parametric generators, serialization/migrations, undo/redo command logic, and the interaction state machines (fed synthetic events and a fake raycaster).
- **End-to-end tests** (Playwright, Chromium only) drive the real app through real pointer events and file inputs, asserting on state exposed via a small `window.__shelves` dev-only seam - no sleeps, no timing-based waits.
- **Visual regression** goldens catch silent rendering defects (washed-out colors, wrong up-axis, wrong material policy) and DOM-chrome layout drift.
  These goldens are only authoritative when captured in a pinned environment (e.g. CI) - they're not meant to be regenerated from an arbitrary local machine.

Run everything with `npm run verify`.

## License

[MIT](./LICENSE)
