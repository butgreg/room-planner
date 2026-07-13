// Dev/e2e-only per-commit counter, fed by the root-level <Profiler> in app/App.tsx (see that
// file's DEV-only wrapping). This is the plan's "Test mode & seam" P3 addition - "a per-gesture
// React commit counter (root <Profiler>)" - and is the ONLY way an outside-React Playwright spec
// can assert "exactly one React commit per gesture" (CLAUDE.md invariant #4 / e2e/
// parametric-placement.spec.ts). Counts commits to the top-level ReactDOM tree only (App and
// everything under it EXCEPT the r3f Canvas's own scene graph, which React mounts through a
// separate reconciler root - see the module doc in App.tsx for why that's the right scope: THREE
// object mutation during a drag never goes through React state per CLAUDE.md's 60fps discipline,
// so DOM-tree commits are exactly the signal this counter needs to guard).
//
// Plain module state (mirrors testHook.ts's `renderer` module-local pattern) rather than a zustand
// slice - deliberately NOT observable from React itself, so nothing in the app can accidentally
// come to depend on it; it only exists for tests to read from the outside via window.__shelves.

let commitCount = 0;

/** Passed directly as a root `<Profiler>`'s `onRender` callback. */
export function recordCommit(): void {
  commitCount += 1;
}

export function getCommitCount(): number {
  return commitCount;
}

/** Callers reset this immediately before the gesture under test so the count that follows is
 * scoped to exactly that gesture, not everything since page load. */
export function resetCommitCount(): void {
  commitCount = 0;
}
