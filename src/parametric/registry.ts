// Central registry of parametric furniture defs. Adding a new type means adding one file under
// `defs/` and one import+entry here - nothing else in this module should ever need to change.

import type { ParametricCategory, ParametricDef } from '@/core/types';
import { applianceBoxDef } from './defs/applianceBox';
import { baseCabinetDef } from './defs/baseCabinet';
import { countertopDef } from './defs/countertop';
import { shelvingUnitDef } from './defs/shelvingUnit';
import { tableDef } from './defs/table';
import { wallCabinetDef } from './defs/wallCabinet';

const defs: ParametricDef[] = [
  shelvingUnitDef,
  countertopDef,
  applianceBoxDef,
  baseCabinetDef,
  wallCabinetDef,
  tableDef,
];

const registry: Map<string, ParametricDef> = new Map(defs.map((def) => [def.typeId, def]));

export function getParametricDef(typeId: string): ParametricDef | undefined {
  return registry.get(typeId);
}

export function listParametricDefs(category?: ParametricCategory): ParametricDef[] {
  const all = Array.from(registry.values());
  return category ? all.filter((def) => def.category === category) : all;
}
