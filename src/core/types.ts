// All lengths are meters, angles are radians. Coordinates are three.js Y-up, right-handed.

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number]; // x, y, z, w

export interface Transform {
  position: Vec3;
  rotation: Quat;
  scale: Vec3; // [1, 1, 1] for all placed objects in v1; kept for schema stability
}

export interface Dims {
  width: number;
  depth: number;
  height: number;
}

export type DisplayUnit = 'mm' | 'cm' | 'm' | 'in' | 'ftin';

export type Mount = 'floor' | 'wall';

// ---------- assets & scan ----------

export type AssetRef = { source: 'curated'; id: string } | { source: 'idb'; hash: string };

export type ScanFormat = 'glb' | 'ply-mesh' | 'ply-points' | 'stl';
export type RenderMode = 'unlit-textured' | 'unlit-vertex-color' | 'matcap' | 'points';
export type UnitConfidence = 'high' | 'medium' | 'low';

export interface ScanCalibration {
  pointA: Vec3; // raw scan-local coordinates
  pointB: Vec3;
  knownDistance: number; // meters
  appliedAt: number;
}

export interface ScanNormalization {
  upCorrection: 'none' | 'z-to-y';
  levelQuaternion?: Quat;
  unitScale: number; // source unit -> meters
  unitConfidence: UnitConfidence;
  calibration?: ScanCalibration;
  floorY: number; // source-local, pre-transform
  centerXZ: [number, number];
}

export interface ScanStats {
  triangles: number;
  vertices: number;
  meshCount: number;
  hasVertexColors: boolean;
  hasTextures: boolean;
  bboxLocal: { min: Vec3; max: Vec3 };
}

export interface ScanInfo {
  assetId: string; // sha-256 key into idb assets store
  fileName: string;
  format: ScanFormat;
  renderMode: RenderMode;
  pointSize?: number; // meters, points mode only
  stats: ScanStats;
  normalization: ScanNormalization;
  decimated: boolean;
  bvhReady: boolean;
}

// ---------- placed objects ----------

export type ParamValue = number | string | boolean;
export type ParamValues = Record<string, ParamValue>;

interface PlacedBase {
  id: string;
  name: string;
  transform: Transform;
  mount: Mount;
  visible: boolean;
}

export interface ParametricObject extends PlacedBase {
  kind: 'parametric';
  typeId: string; // key into parametric registry
  params: ParamValues;
}

export interface AssetObject extends PlacedBase {
  kind: 'asset';
  assetRef: AssetRef;
  dims: Dims; // cached so scenes stay renderable as placeholder boxes if the asset is missing
}

export type PlacedObject = ParametricObject | AssetObject;

// ---------- measurements & camera ----------

export interface Measurement {
  id: string;
  name?: string;
  a: Vec3; // world space, meters
  b: Vec3;
  createdAt: number;
}

export interface CameraState {
  position: Vec3;
  target: Vec3;
}

// ---------- documents ----------

export const SCENE_SCHEMA_VERSION = 1 as const;

export interface SceneDoc {
  schemaVersion: number;
  scan: ScanInfo | null;
  objects: PlacedObject[];
  measurements: Measurement[];
  camera: CameraState | null;
}

export interface ProjectMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

// ---------- parametric system ----------

export type ParamSpec =
  | {
      kind: 'length';
      id: string;
      label: string;
      min: number;
      max: number;
      step: number;
      default: number;
    }
  | { kind: 'count'; id: string; label: string; min: number; max: number; default: number }
  | {
      kind: 'enum';
      id: string;
      label: string;
      options: { value: string; label: string }[];
      default: string;
    }
  | { kind: 'boolean'; id: string; label: string; default: boolean };

export type ParametricCategory = 'storage' | 'kitchen' | 'appliance' | 'furniture';

export interface ParametricDef {
  typeId: string;
  label: string;
  category: ParametricCategory;
  params: ParamSpec[];
  generate(params: ParamValues): import('three').Group;
  boundingSize(params: ParamValues): Dims;
  onParamChange?(changedId: string, values: ParamValues): ParamValues;
}
