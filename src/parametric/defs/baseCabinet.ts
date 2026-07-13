// Floor-standing kitchen base cabinet: a carcass (two side panels + back + bottom) sitting on a
// recessed toe kick, with a slab front split into `doorCount` door-shaped panels. Pairs with
// `countertop.ts` as a separate stackable piece - this def's own height stops at the cabinet box,
// per its default (0.87m) sitting just under standard 0.9m counter height once a countertop slab
// is placed on top.

import { Group, Mesh } from 'three';
import type { Dims, ParametricDef, ParamSpec, ParamValues } from '@/core/types';
import { panel } from '../geo';
import { type WoodMaterialId, woodMaterials } from '../materials';

const SIDE_THICKNESS = 0.018;
const BACK_THICKNESS = 0.009;
const BOTTOM_THICKNESS = 0.018;
const DOOR_THICKNESS = 0.018;
const DOOR_GAP = 0.003;

const TOE_KICK_HEIGHT = 0.1;
const TOE_KICK_RECESS = 0.05; // set-back of the toe kick trim from the cabinet's front face
const TOE_KICK_THICKNESS = 0.02; // front-to-back thickness of the toe kick trim panel

const params: ParamSpec[] = [
  { kind: 'length', id: 'width', label: 'Width', min: 0.3, max: 1.2, step: 0.01, default: 0.6 },
  { kind: 'length', id: 'depth', label: 'Depth', min: 0.5, max: 0.7, step: 0.01, default: 0.6 },
  {
    kind: 'length',
    id: 'height',
    label: 'Height',
    min: 0.85,
    max: 0.95,
    step: 0.01,
    default: 0.87,
  },
  { kind: 'count', id: 'doorCount', label: 'Doors', min: 1, max: 2, default: 1 },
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
  doorCount: number;
} {
  return {
    width: values.width as number,
    depth: values.depth as number,
    height: values.height as number,
    doorCount: values.doorCount as number,
  };
}

function boundingSize(values: ParamValues): Dims {
  const { width, depth, height } = readDims(values);
  return { width, depth, height };
}

function generate(values: ParamValues): Group {
  const { width, depth, height, doorCount } = readDims(values);
  const materialId = (values.material as WoodMaterialId) ?? 'whiteLaminate';
  const material = woodMaterials[materialId] ?? woodMaterials.whiteLaminate;

  const group = new Group();

  const carcassHeight = height - TOE_KICK_HEIGHT;
  const carcassCenterY = TOE_KICK_HEIGHT + carcassHeight / 2;
  const sideX = width / 2 - SIDE_THICKNESS / 2;

  const leftSide = new Mesh(
    panel(SIDE_THICKNESS, depth, carcassHeight, [-sideX, carcassCenterY, 0]),
    material,
  );
  const rightSide = new Mesh(
    panel(SIDE_THICKNESS, depth, carcassHeight, [sideX, carcassCenterY, 0]),
    material,
  );
  group.add(leftSide, rightSide);

  const backZ = -depth / 2 + BACK_THICKNESS / 2;
  const back = new Mesh(
    panel(width - 2 * SIDE_THICKNESS, BACK_THICKNESS, carcassHeight, [0, carcassCenterY, backZ]),
    material,
  );
  group.add(back);

  const bottomY = TOE_KICK_HEIGHT + BOTTOM_THICKNESS / 2;
  const bottom = new Mesh(
    panel(width - 2 * SIDE_THICKNESS, depth, BOTTOM_THICKNESS, [0, bottomY, 0]),
    material,
  );
  group.add(bottom);

  // Toe kick trim: recessed from the front face, spanning the interior width at the base.
  const toeKickZ = depth / 2 - TOE_KICK_RECESS - TOE_KICK_THICKNESS / 2;
  const toeKick = new Mesh(
    panel(width - 2 * SIDE_THICKNESS, TOE_KICK_THICKNESS, TOE_KICK_HEIGHT, [
      0,
      TOE_KICK_HEIGHT / 2,
      toeKickZ,
    ]),
    material,
  );
  group.add(toeKick);

  // Front door slab(s), flush with the front face.
  const doorZ = depth / 2 - DOOR_THICKNESS / 2;
  const interiorWidth = width - 2 * SIDE_THICKNESS;
  const count = doorCount === 2 ? 2 : 1;
  if (count === 1) {
    const door = new Mesh(
      panel(interiorWidth, DOOR_THICKNESS, carcassHeight, [0, carcassCenterY, doorZ]),
      material,
    );
    group.add(door);
  } else {
    const doorWidth = (interiorWidth - DOOR_GAP) / 2;
    const leftDoor = new Mesh(
      panel(doorWidth, DOOR_THICKNESS, carcassHeight, [
        -(doorWidth / 2 + DOOR_GAP / 2),
        carcassCenterY,
        doorZ,
      ]),
      material,
    );
    const rightDoor = new Mesh(
      panel(doorWidth, DOOR_THICKNESS, carcassHeight, [
        doorWidth / 2 + DOOR_GAP / 2,
        carcassCenterY,
        doorZ,
      ]),
      material,
    );
    group.add(leftDoor, rightDoor);
  }

  return group;
}

export const baseCabinetDef: ParametricDef = {
  typeId: 'baseCabinet',
  label: 'Base Cabinet',
  category: 'kitchen',
  params,
  generate,
  boundingSize,
};
