// Wall-mounted kitchen cabinet: same carcass approach as baseCabinet (sides + back + bottom) but
// with a top panel instead of a toe kick, `shelfCount` interior shelves, and a single front door
// slab. `mount: 'wall'` is a placed-object-level field set by the placement machine (see
// `interaction/machines/place.ts`) - this def only needs the usual generator convention of
// origin at the footprint center, y=0 at its own local base; the placement tool positions that
// local origin against the wall in world space.

import { Group, Mesh } from 'three';
import type { Dims, ParametricDef, ParamSpec, ParamValues } from '@/core/types';
import { panel } from '../geo';
import { type WoodMaterialId, woodMaterials } from '../materials';

const SIDE_THICKNESS = 0.018;
const BACK_THICKNESS = 0.009;
const TOP_BOTTOM_THICKNESS = 0.018;
const DOOR_THICKNESS = 0.018;
const SHELF_THICKNESS = 0.018;

const params: ParamSpec[] = [
  { kind: 'length', id: 'width', label: 'Width', min: 0.3, max: 1.2, step: 0.01, default: 0.6 },
  { kind: 'length', id: 'depth', label: 'Depth', min: 0.25, max: 0.4, step: 0.01, default: 0.3 },
  { kind: 'length', id: 'height', label: 'Height', min: 0.3, max: 0.9, step: 0.01, default: 0.7 },
  { kind: 'count', id: 'shelfCount', label: 'Shelves', min: 0, max: 4, default: 1 },
  {
    kind: 'enum',
    id: 'material',
    label: 'Material',
    options: [
      { value: 'oak', label: 'Oak' },
      { value: 'walnut', label: 'Walnut' },
      { value: 'whiteLaminate', label: 'White Laminate' },
    ],
    default: 'whiteLaminate',
  },
];

function readDims(values: ParamValues): {
  width: number;
  depth: number;
  height: number;
  shelfCount: number;
} {
  return {
    width: values.width as number,
    depth: values.depth as number,
    height: values.height as number,
    shelfCount: values.shelfCount as number,
  };
}

function boundingSize(values: ParamValues): Dims {
  const { width, depth, height } = readDims(values);
  return { width, depth, height };
}

function generate(values: ParamValues): Group {
  const { width, depth, height, shelfCount } = readDims(values);
  const materialId = (values.material as WoodMaterialId) ?? 'whiteLaminate';
  const material = woodMaterials[materialId] ?? woodMaterials.whiteLaminate;

  const group = new Group();

  const sideX = width / 2 - SIDE_THICKNESS / 2;
  const sideCenterY = height / 2;

  const leftSide = new Mesh(
    panel(SIDE_THICKNESS, depth, height, [-sideX, sideCenterY, 0]),
    material,
  );
  const rightSide = new Mesh(
    panel(SIDE_THICKNESS, depth, height, [sideX, sideCenterY, 0]),
    material,
  );
  group.add(leftSide, rightSide);

  const backZ = -depth / 2 + BACK_THICKNESS / 2;
  const back = new Mesh(
    panel(width - 2 * SIDE_THICKNESS, BACK_THICKNESS, height, [0, sideCenterY, backZ]),
    material,
  );
  group.add(back);

  const interiorWidth = width - 2 * SIDE_THICKNESS;

  const bottomY = TOP_BOTTOM_THICKNESS / 2;
  const bottom = new Mesh(
    panel(interiorWidth, depth, TOP_BOTTOM_THICKNESS, [0, bottomY, 0]),
    material,
  );
  group.add(bottom);

  const topY = height - TOP_BOTTOM_THICKNESS / 2;
  const top = new Mesh(panel(interiorWidth, depth, TOP_BOTTOM_THICKNESS, [0, topY, 0]), material);
  group.add(top);

  // Shelves evenly spaced in the interior span, between the bottom and top panels.
  const interiorBottom = TOP_BOTTOM_THICKNESS;
  const interiorTop = height - TOP_BOTTOM_THICKNESS;
  const halfShelf = SHELF_THICKNESS / 2;
  for (let i = 0; i < shelfCount; i++) {
    const t = shelfCount === 1 ? 0.5 : (i + 1) / (shelfCount + 1);
    const raw = interiorBottom + t * (interiorTop - interiorBottom);
    const shelfCenterY = Math.min(
      Math.max(raw, interiorBottom + halfShelf),
      interiorTop - halfShelf,
    );
    const shelf = new Mesh(
      panel(interiorWidth, depth, SHELF_THICKNESS, [0, shelfCenterY, 0]),
      material,
    );
    group.add(shelf);
  }

  const doorZ = depth / 2 - DOOR_THICKNESS / 2;
  const door = new Mesh(
    panel(interiorWidth, DOOR_THICKNESS, height, [0, sideCenterY, doorZ]),
    material,
  );
  group.add(door);

  return group;
}

export const wallCabinetDef: ParametricDef = {
  typeId: 'wallCabinet',
  label: 'Wall Cabinet',
  category: 'kitchen',
  params,
  generate,
  boundingSize,
};
