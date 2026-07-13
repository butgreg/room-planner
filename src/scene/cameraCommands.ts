// Small imperative registry for cross-module camera commands, mirroring `app/testHook.ts`'s
// `registerRenderer` pattern (a module-level singleton, not a store field - the camera-affecting
// handler is a live imperative operation on `CameraControls`, not serializable state, so it has
// no business living in zustand per CLAUDE.md invariant #3).
//
// `CameraRig.tsx` registers the actual "frame to fit" implementation on mount. `app/shortcuts.ts`'s
// `F` key (and any other future caller) only ever calls `requestFrame` - it never needs to know
// whether `CameraRig` has mounted yet; `requestFrame` is a no-op until it has.

export type FrameTarget = 'all' | 'selection';

type FrameHandler = (target: FrameTarget) => void;

let frameHandler: FrameHandler | null = null;

/**
 * Registers the active "frame camera to fit `target`" implementation. Only one handler is ever
 * meaningful at a time (there is exactly one `CameraRig` mounted per app instance); returns an
 * unregister function that clears the registration ONLY if it still belongs to this call (guards
 * against a stale unmount's cleanup clobbering a newer registration in unusual remount orders).
 */
export function registerFrameHandler(fn: FrameHandler): () => void {
  frameHandler = fn;
  return () => {
    if (frameHandler === fn) frameHandler = null;
  };
}

/** No-op if nothing is currently registered (e.g. called before `CameraRig` mounts). */
export function requestFrame(target: FrameTarget): void {
  frameHandler?.(target);
}
