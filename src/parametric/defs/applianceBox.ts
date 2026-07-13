// A box standing in for a major kitchen appliance (fridge/washer/dishwasher/range). Selecting a
// `preset` rewrites width/depth/height to realistic fixed real-world dimensions via
// onParamChange - generate() itself stays a pure function of whatever dims are in params.

import { Group, Mesh } from 'three';
import type { Dims, ParametricDef, ParamSpec, ParamValues } from '@/core/types';
import { box } from '../geo';
import { applianceSteel } from '../materials';

export type AppliancePreset = 'fridge' | 'washer' | 'dishwasher' | 'range';

// Meters (width x depth x height); reasonable real-world approximations.
const PRESET_DIMS: Record<AppliancePreset, Dims> = {
  fridge: { width: 0.9, depth: 0.75, height: 1.8 },
  washer: { width: 0.6, depth: 0.6, height: 0.85 },
  dishwasher: { width: 0.6, depth: 0.6, height: 0.85 },
  range: { width: 0.76, depth: 0.65, height: 0.9 },
};

const params: ParamSpec[] = [
  {
    kind: 'enum',
    id: 'preset',
    label: 'Appliance',
    options: [
      { value: 'fridge', label: 'Refrigerator' },
      { value: 'washer', label: 'Washer' },
      { value: 'dishwasher', label: 'Dishwasher' },
      { value: 'range', label: 'Range' },
    ],
    default: 'fridge',
  },
  {
    kind: 'length',
    id: 'width',
    label: 'Width',
    min: 0.4,
    max: 1.2,
    step: 0.01,
    default: PRESET_DIMS.fridge.width,
  },
  {
    kind: 'length',
    id: 'depth',
    label: 'Depth',
    min: 0.4,
    max: 1.0,
    step: 0.01,
    default: PRESET_DIMS.fridge.depth,
  },
  {
    kind: 'length',
    id: 'height',
    label: 'Height',
    min: 0.5,
    max: 2.2,
    step: 0.01,
    default: PRESET_DIMS.fridge.height,
  },
];

function readDims(values: ParamValues): Dims {
  return {
    width: values.width as number,
    depth: values.depth as number,
    height: values.height as number,
  };
}

function boundingSize(values: ParamValues): Dims {
  return readDims(values);
}

function generate(values: ParamValues): Group {
  const { width, depth, height } = readDims(values);
  const group = new Group();
  const body = new Mesh(box(width, depth, height, [0, height / 2, 0]), applianceSteel);
  group.add(body);
  return group;
}

function onParamChange(changedId: string, values: ParamValues): ParamValues {
  if (changedId !== 'preset') return values;
  const preset = values.preset as AppliancePreset;
  const dims = PRESET_DIMS[preset];
  if (!dims) return values;
  return { ...values, width: dims.width, depth: dims.depth, height: dims.height };
}

export const applianceBoxDef: ParametricDef = {
  typeId: 'applianceBox',
  label: 'Appliance',
  category: 'appliance',
  params,
  generate,
  boundingSize,
  onParamChange,
};
