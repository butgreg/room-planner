// Shared visual constants for the P2 tool overlays (MeasurementLayer, MeasureCursor,
// CalibrateTool, LevelTool). Kept in one place so every overlay reads the same accent/danger
// hues as the DOM chrome's `@theme` tokens (src/index.css) without each scene component
// duplicating the literal. These are three.js material colors, not Tailwind classes - `scene/`
// renders inside <Canvas> and has no access to CSS custom properties, so the hex values are
// necessarily re-stated here rather than imported from a token layer.

/** Matches `--color-accent` in src/index.css. */
export const ACCENT_COLOR = '#4c8dff';
/** Matches `--color-danger` in src/index.css. */
export const DANGER_COLOR = '#ff5c5c';

/** Standard axis-gizmo colors for the selected measurement's delta triad. */
export const AXIS_COLORS = { x: '#ff6b6b', y: '#5cd88a', z: '#4c8dff' } as const;

/** World-space (meters) radii for the small sphere markers/cursor dot every tool overlay uses. */
export const CURSOR_DOT_RADIUS = 0.012;
export const MARKER_RADIUS = 0.016;
