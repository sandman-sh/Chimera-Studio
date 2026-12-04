// Scene model: the saved source of truth for a revision. Millimetres, Z-up, right-handed.
// +X right, +Y back, +Z up. All positions are centres.

export const SCENE_VERSION = 1;

export type Axis = "x" | "y" | "z";
export type Vec3 = { x: number; y: number; z: number };
/** width = X, depth = Y, height = Z (millimetres). */
export type Size3 = { width: number; depth: number; height: number };

export type BoxShape = { kind: "box"; size: Size3 };
export type CylinderShape = { kind: "cylinder"; radius: number; height: number; axis: Axis };
export type SphereShape = { kind: "sphere"; radius: number };
export type ConeShape = { kind: "cone"; bottomRadius: number; topRadius: number; height: number; axis: Axis };
export type PipeShape = { kind: "pipe"; outerRadius: number; innerRadius: number; height: number; axis: Axis };
export type TorusShape = { kind: "torus"; majorRadius: number; tubeRadius: number; axis: Axis };
/**
 * Safe composable primitives Siro can combine into complex printable objects. Each remains reconstructible from the
 * scene and compiles through an app-owned Forma template; no arbitrary model code is stored.
 */
export type Shape = BoxShape | CylinderShape | SphereShape | ConeShape | PipeShape | TorusShape;

export type EdgeSelector = "vertical" | "top" | "bottom";
export type EdgeTreatment = { selector: EdgeSelector; style: "round" | "chamfer"; size: number };

/** Offsets are relative to the part centre so features move with the part. */
export type RectCut = {
  id: string;
  kind: "rect_cut";
  name: string;
  size: Size3;
  offset: Vec3;
  /** Recorded so the UI can say where an opening came from. */
  source?: { referenceId: string } | null;
};
export type HoleCut = {
  id: string;
  kind: "hole";
  name: string;
  radius: number;
  axis: Axis;
  offset: Vec3;
  /** null = through the whole part along `axis`; otherwise blind from the +axis face. */
  depth: number | null;
};
export type Feature = RectCut | HoleCut;

export type Part = {
  id: string;
  name: string;
  shape: Shape;
  position: Vec3;
  edges: EdgeTreatment[];
  features: Feature[];
};

export type ReferenceKind = "object" | "clearance";
export type ReferenceVolume = {
  id: string;
  name: string;
  kind: ReferenceKind;
  size: Size3;
  position: Vec3;
  /**
   * Clearance volumes only: the minimum gap (mm) every part must keep from this volume, measured on the built solids.
   * Absent or 0 = the original rule (no overlap, no contact). Older scenes have no value and keep that meaning.
   */
  requiredClearance?: number;
};

export type Scene = {
  version: typeof SCENE_VERSION;
  units: "mm";
  axes: "z-up";
  /** Monotonic counter used to mint stable IDs. */
  seq: number;
  parts: Part[];
  references: ReferenceVolume[];
};

export type BBox = { min: Vec3; max: Vec3 };

export function emptyScene(): Scene {
  return { version: SCENE_VERSION, units: "mm", axes: "z-up", seq: 0, parts: [], references: [] };
}

export function cloneScene(scene: Scene): Scene {
  return structuredClone(scene);
}

/** Outer extents of a shape along X, Y, Z (before features). */
export function shapeExtents(shape: Shape): Vec3 {
  if (shape.kind === "box") return { x: shape.size.width, y: shape.size.depth, z: shape.size.height };
  if (shape.kind === "sphere") {
    const d = shape.radius * 2;
    return { x: d, y: d, z: d };
  }
  if (shape.kind === "torus") {
    const outer = (shape.majorRadius + shape.tubeRadius) * 2;
    const tube = shape.tubeRadius * 2;
    if (shape.axis === "x") return { x: tube, y: outer, z: outer };
    if (shape.axis === "y") return { x: outer, y: tube, z: outer };
    return { x: outer, y: outer, z: tube };
  }
  const radius = shape.kind === "pipe" ? shape.outerRadius : shape.kind === "cone" ? Math.max(shape.bottomRadius, shape.topRadius) : shape.radius;
  const d = radius * 2;
  if (shape.axis === "x") return { x: shape.height, y: d, z: d };
  if (shape.axis === "y") return { x: d, y: shape.height, z: d };
  return { x: d, y: d, z: shape.height };
}

export function boxBBox(center: Vec3, ext: Vec3): BBox {
  return {
    min: { x: center.x - ext.x / 2, y: center.y - ext.y / 2, z: center.z - ext.z / 2 },
    max: { x: center.x + ext.x / 2, y: center.y + ext.y / 2, z: center.z + ext.z / 2 },
  };
}

export function partBBox(part: Part): BBox {
  return boxBBox(part.position, shapeExtents(part.shape));
}

export function referenceBBox(ref: ReferenceVolume): BBox {
  return boxBBox(ref.position, sizeToVec(ref.size));
}

export function sizeToVec(s: Size3): Vec3 {
  return { x: s.width, y: s.depth, z: s.height };
}

export function vecToSize(v: Vec3): Size3 {
  return { width: v.x, depth: v.y, height: v.z };
}

export function sceneBBox(scene: Scene, includeReferences = true): BBox | null {
  const boxes = [
    ...scene.parts.map(partBBox),
    ...(includeReferences ? scene.references.map(referenceBBox) : []),
  ];
  if (boxes.length === 0) return null;
  return unionBBox(boxes);
}

export function unionBBox(boxes: BBox[]): BBox {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const b of boxes) {
    for (const a of AXES) {
      min[a] = Math.min(min[a], b.min[a]);
      max[a] = Math.max(max[a], b.max[a]);
    }
  }
  return { min, max };
}

/** Gap between two boxes: max over axes of the separation (negative = overlap on every axis). */
export function bboxGap(a: BBox, b: BBox): number {
  let gap = -Infinity;
  for (const ax of AXES) {
    const g = Math.max(a.min[ax] - b.max[ax], b.min[ax] - a.max[ax]);
    gap = Math.max(gap, g);
  }
  return gap;
}

export const AXES: readonly Axis[] = ["x", "y", "z"] as const;

export function formaPartName(partId: string): string {
  return `p_${partId}`;
}

export function formaRefName(refId: string): string {
  return `r_${refId}`;
}

/** Resolve a Forma/GLB node name like `p_part_3` back to the stable part ID. */
export function partIdFromFormaName(name: string): string | null {
  const m = /^p_([a-z][a-z0-9_]*)$/.exec(name);
  return m ? m[1] : null;
}

export function findPart(scene: Scene, id: string): Part | undefined {
  return scene.parts.find((p) => p.id === id);
}

export function findReference(scene: Scene, id: string): ReferenceVolume | undefined {
  return scene.references.find((r) => r.id === id);
}

export function describeShape(shape: Shape): string {
  if (shape.kind === "box") {
    const s = shape.size;
    return `box ${mm(s.width)} × ${mm(s.depth)} × ${mm(s.height)} mm`;
  }
  if (shape.kind === "sphere") return `sphere Ø${mm(shape.radius * 2)} mm`;
  if (shape.kind === "cone") return `cone r ${mm(shape.bottomRadius)} → ${mm(shape.topRadius)} × h ${mm(shape.height)} mm`;
  if (shape.kind === "pipe") return `pipe Ø${mm(shape.outerRadius * 2)} / ${mm(shape.innerRadius * 2)} × h ${mm(shape.height)} mm`;
  if (shape.kind === "torus") return `torus R ${mm(shape.majorRadius)} / r ${mm(shape.tubeRadius)} mm`;
  return `cylinder r ${mm(shape.radius)} × h ${mm(shape.height)} mm along ${shape.axis.toUpperCase()}`;
}

/** Format a millimetre value compactly: 4, 4.5, 0.25. */
export function mm(v: number): string {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? "0" : String(r);
}

export const ID_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
