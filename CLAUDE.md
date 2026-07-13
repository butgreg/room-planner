# Shelves

A client-only web app for home improvement planning: upload a 3D room scan (GLB / PLY / STL, typically from iPhone/iPad LiDAR apps like Polycam or Scaniverse), view it interactively, take accurate real-world measurements, and preview furniture (parametric built-ins, a curated GLB library, user uploads) placed in the scan.
Snappy, minimalist, desktop-first UI.

Full implementation plan (context, subsystem decisions, build order, verification strategy): `/home/kali/.claude/plans/imperative-wiggling-koala.md`.
Read it before starting any phase you haven't touched yet - this file only holds the invariants that must survive every change.

## Stack

Vite + React 19 + TypeScript (strict) + `@react-three/fiber` + `@react-three/drei` + `three-mesh-bvh` + zustand + `idb` + Tailwind v4. Biome for lint/format. Vitest for unit tests, Playwright for e2e. No backend, no router, no server-state lib.

## Non-negotiable invariants

These are load-bearing. Violating them is a bug even if the feature "works."

1. **Meters everywhere.** Internal unit is meters, Y-up, right-handed, always. Unit conversion (mm/cm/in/ft-in) happens *only* in `core/units.ts` - no other module may know inches exist. Scan/upload normalization is a stored transform, never baked into geometry.
2. **Purity boundary.** `core/` and `interaction/` import nothing app-local and never import React or the DOM (three.js math types are fine). `ui/` and `scene/` never import each other - they talk only through the zustand store. `scene/InteractionController.tsx` is a thin adapter; the actual tool state machines live in `interaction/machines/`.
3. **THREE objects never go in zustand.** The scan's loaded geometry/materials live in `scan/assets.ts`'s module-level registry, keyed by id. The store holds metadata only.
4. **60fps discipline.** During a drag/gesture, three.js `Object3D`s are the source of truth - mutate them directly in `pointermove`, write the same values to `state/transient.ts` (a vanilla zustand store, not React state). React/the main store see exactly one commit per gesture, on `pointerup`. Every visual change calls `invalidate()` (the canvas runs `frameloop="demand"`).
5. **Undo invariant.** Doc slices (`objects`, `measurements`) mutate *only* through `execute/undo/redo` in `state/history.ts` / `state/commands.ts`. No component calls a doc-slice setter directly. One command per gesture; typed-input commits merge via `mergeKey` within 1s; Esc mid-drag reverts with no history entry.
6. **Disposal chokepoint.** All `BufferGeometry`/texture disposal goes through `core/dispose.ts`. Materials in `parametric/materials.ts` are shared, cached, and never disposed - only geometries are. Replacing a scan or deleting an object must return `gl.info.memory.geometries` to its pre-change baseline.
7. **Schema stability.** `SceneDoc.schemaVersion` + `persistence/serialize.ts`'s `migrateSceneDoc` gate every load path (idb and `.shelves` import). Assets are content-addressed by sha-256; GC is sweep-only at startup, never eager on delete.

## Testing & quality gates

`npm run verify` = typecheck + lint + vitest, and must pass before any phase is considered done (`test:e2e` joins from P1, `check-manifest` joins at P5 - see the plan's Build order).

- **Bug-fix policy**: reproduce end-to-end as a user would trigger it, *before* assuming a cause. Land the fix with a failing-first regression test at the lowest layer that reproduces it (vitest for pure layers, Playwright for integration behavior).
- **Flakiness policy**: `retries: 0`, no `waitForTimeout` sleeps in specs (use the `window.__shelves` seam's `ready`/`frameSettled()`), fix any observed flake as part of the current task - never skip or quarantine.
- **Pixel-perfection**: if a UI surface looks off, even unrelated to the current task, fix it along the way (per standing user guidelines).
- No em dashes in any file this project writes as prose (Markdown, commit messages, code comments) - plain dashes only. One sentence per line in long Markdown docs.

## The dev team (subagents)

Specialists in `.claude/agents/`, invoked via the `Agent` tool's `subagent_type`, or fanned out via `.claude/workflows/implement-phase.js`:

| Agent | Owns |
|---|---|
| `rendering-engineer` | `scan/`, `scene/` (r3f components), camera, materials, BVH, perf |
| `interaction-engineer` | `interaction/` (pure tool state machines), `scene/InteractionController.tsx` |
| `state-persistence-engineer` | `state/`, `persistence/` |
| `parametric-engineer` | `parametric/`, furniture generators |
| `ui-engineer` | `ui/` (DOM chrome), Tailwind tokens |
| `qa-engineer` | `scripts/make-fixtures.ts`, vitest suites, Playwright specs, `e2e/` |
| `ux-reviewer` | drives the running app, pixel-perfection and interaction-feel review |
| `code-reviewer` | read-only; verifies the invariants above on any diff |

Default to running independent subsystem work in parallel (`Agent` tool, multiple calls in one message, or the `implement-phase` workflow) rather than serially. Reserve serial/sequenced work for genuine dependencies (e.g. the UI layer needs the store shape to exist first).

**Custom subagent registration caveat**: these `.claude/agents/*.md` types are only picked up by the harness at session startup. If `Agent`/`Workflow` reports "agent type '...' not found" mid-session (e.g. right after these files were created or edited), the fix is a fresh session, not a code change. Until then, fall back to `general-purpose` and inline the relevant persona paragraph from the agent's `.md` file directly into the task prompt - this reproduces the same behavior without relying on registration.

## Directory map

See the plan for the full annotated tree. Quick reference: `core/` pure domain + units, `interaction/` pure tool machines, `scan/` ingestion pipeline, `state/` zustand + transient + history, `scene/` r3f components, `parametric/` furniture defs, `library/` curated + uploaded assets, `persistence/` idb + serialize + export, `ui/` DOM chrome, `e2e/` Playwright, `scripts/` fixture/library generators, `fixtures-real/` git-ignored real LiDAR scans for manual gates.
