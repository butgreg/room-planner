// Scan material policy - all unlit, per CLAUDE.md ("material policy is unlit everywhere for scan
// geometry - LiDAR captures bake in lighting, never PBR-light a scan"):
//   - textured mesh (GLB with a color/base-color texture) -> unlit MeshBasicMaterial + map
//   - vertex-colored mesh (GLB or PLY with a color attribute) -> unlit MeshBasicMaterial,
//     vertexColors: true
//   - colorless mesh (STL, or GLB/PLY with neither texture nor vertex colors) -> MeshMatcapMaterial
//     with a neutral gray clay matcap
//   - PLY point cloud -> PointsMaterial, vertexColors + sizeAttenuation, ~8mm default size
// All scan mesh materials use THREE.DoubleSide (LiDAR meshes routinely have inconsistent winding).

import {
  DoubleSide,
  type Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshMatcapMaterial,
  MeshStandardMaterial,
  Points,
  PointsMaterial,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
} from 'three';
import type { RenderMode } from '@/core/types';

export const DEFAULT_POINT_SIZE_M = 0.008;
const MATCAP_URL = '/matcaps/neutral-clay.png';

let matcapTexture: Texture | null = null;
function getMatcapTexture(): Texture {
  if (!matcapTexture) {
    matcapTexture = new TextureLoader().load(MATCAP_URL);
    matcapTexture.colorSpace = SRGBColorSpace;
    // Module-level singleton shared across every scan's MeshMatcapMaterial - core/dispose.ts's
    // generic per-material texture walk must skip it (see the `userData.shared` check there),
    // or replacing one matcap-mode scan would permanently dispose this texture for all future
    // scans.
    matcapTexture.userData.shared = true;
  }
  return matcapTexture;
}

function extractColorMap(material: Material | Material[] | undefined): Texture | null {
  const mat = Array.isArray(material) ? material[0] : material;
  if (mat instanceof MeshStandardMaterial && mat.map) {
    return mat.map;
  }
  // Duck-type any other three material carrying a `.map` (e.g. MeshBasicMaterial from a
  // pre-baked GLB) without importing every material class.
  const maybeMap = (mat as { map?: Texture | null } | undefined)?.map;
  return maybeMap ?? null;
}

export interface MaterialAssignmentResult {
  renderMode: RenderMode;
  pointSize?: number;
  hasTextures: boolean;
  hasVertexColors: boolean;
}

const MODE_PRIORITY: RenderMode[] = ['points', 'unlit-textured', 'unlit-vertex-color', 'matcap'];

/** Opacity applied to the scan while the x-ray toggle (`prefs.xray`, P6) is on - low enough that
 * placed objects/measurements behind the scan read clearly, per the plan's "dual-pass Line2
 * (depth-tested full opacity + x-ray 25%)" precedent for the same visual language. */
export const XRAY_OPACITY = 0.25;

/**
 * Walks every Mesh/Points child of `group`, replacing its material per the policy above (in
 * place - existing materials from GLTFLoader are dropped and not disposed here; that is the
 * caller's/registry's job if it matters). Returns a single summary RenderMode for ScanInfo,
 * chosen by priority when a scan mixes modes across meshes (a textured GLB room with one
 * untextured prop mesh, for example) - see MODE_PRIORITY.
 */
export function assignScanMaterials(group: Group): MaterialAssignmentResult {
  const modesSeen = new Set<RenderMode>();
  let hasTextures = false;
  let hasVertexColors = false;

  group.traverse((obj) => {
    if (obj instanceof Points) {
      obj.material = new PointsMaterial({
        vertexColors: true,
        sizeAttenuation: true,
        size: DEFAULT_POINT_SIZE_M,
      });
      modesSeen.add('points');
      hasVertexColors = hasVertexColors || obj.geometry.hasAttribute('color');
      return;
    }

    if (!(obj instanceof Mesh)) return;

    const colorMap = extractColorMap(obj.material);
    const vertexColored = obj.geometry.hasAttribute('color');

    if (colorMap) {
      colorMap.colorSpace = SRGBColorSpace;
      obj.material = new MeshBasicMaterial({ map: colorMap, side: DoubleSide });
      modesSeen.add('unlit-textured');
      hasTextures = true;
    } else if (vertexColored) {
      obj.material = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide });
      modesSeen.add('unlit-vertex-color');
      hasVertexColors = true;
    } else {
      obj.material = new MeshMatcapMaterial({ matcap: getMatcapTexture(), side: DoubleSide });
      modesSeen.add('matcap');
    }
  });

  const renderMode = MODE_PRIORITY.find((mode) => modesSeen.has(mode)) ?? 'matcap';
  return {
    renderMode,
    ...(renderMode === 'points' ? { pointSize: DEFAULT_POINT_SIZE_M } : {}),
    hasTextures,
    hasVertexColors,
  };
}

/**
 * Toggles the x-ray look (P6, `prefs.xray`) directly on `group`'s already-assigned materials, in
 * place - no clone-swap needed here, unlike `scene/selectionHighlight.ts`'s technique for
 * parametric objects. Every material `assignScanMaterials` creates above is a fresh instance
 * exclusive to this one scan's meshes (only the neutral-clay `MeshMatcapMaterial`'s *texture* is
 * a shared singleton, see `getMatcapTexture`'s comment - the materials themselves are never
 * shared, unlike `parametric/materials.ts`'s cached wood palette), and this app only ever has one
 * scan loaded at a time, so there is no other consumer whose rendering this toggle could
 * accidentally affect.
 *
 * Works uniformly across every `RenderMode` (unlit-textured / unlit-vertex-color / matcap /
 * points) because `transparent`/`opacity`/`depthWrite` are plain `THREE.Material` base properties
 * that every one of `assignScanMaterials`' material classes inherits - no per-mode branching
 * needed. `depthWrite` is disabled while x-rayed to avoid the translucent scan mesh self-occluding
 * its own back faces (a standard x-ray rendering technique), and restored on toggle-off.
 */
export function setScanXray(group: Group, xray: boolean): void {
  group.traverse((obj) => {
    const material = (obj as unknown as { material?: Material | Material[] }).material;
    if (!material) return;
    const materials = Array.isArray(material) ? material : [material];
    for (const mat of materials) {
      mat.transparent = xray;
      mat.opacity = xray ? XRAY_OPACITY : 1;
      mat.depthWrite = !xray;
    }
  });
}
