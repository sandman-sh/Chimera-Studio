// Pure, deterministic scene transforms with semantic validation. The only way a scene changes.
import {
  AXES,
  type Axis,
  type BBox,
  type EdgeTreatment,
  type Feature,
  type Part,
  type ReferenceVolume,
  type Scene,
  type Vec3,
  boxBBox,
  cloneScene,
  describeShape,
  findPart,
  findReference,
  mm,
  partBBox,
  referenceBBox,
  sceneBBox,
  shapeExtents,
  sizeToVec,
} from "./scene.ts";
import { LIMITS, type Operation } from "./operations.ts";

export class OperationError extends Error {
  readonly index: number;
  readonly opType: string;
  constructor(index: number, opType: string, message: string) {
    super(message);
    this.name = "OperationError";
    this.index = index;
    this.opType = opType;
  }
}

export type ApplyResult = {
  scene: Scene;
  /** Plain-language change lines, one or more per operation. */
  changes: string[];
  /** Part IDs added or modified (used to draw the preview overlay). */
  touchedParts: string[];
  removedParts: string[];
  touchedReferences: string[];
};

const EPS = 0.01;
const AXIS_DIM: Record<Axis, "width" | "depth" | "height"> = { x: "width", y: "depth", z: "height" };
const DIM_AXIS: Record<"width" | "depth" | "height", Axis> = { width: "x", depth: "y", height: "z" };
const SIGN_LABEL = (axis: Axis, d: number) => `${d < 0 ? "−" : "+"}${axis.toUpperCase()}`;

export function applyOperations(input: Scene, ops: Operation[]): ApplyResult {
  if (ops.length > LIMITS.maxOperations) {
    throw new OperationError(0, "list", `At most ${LIMITS.maxOperations} operations can be applied at once.`);
  }
  const scene = cloneScene(input);
  const keys = new Map<string, string>();
  const changes: string[] = [];
  const touched = new Set<string>();
  const removed = new Set<string>();
  const touchedRefs = new Set<string>();
  const startCentre = centreOf(sceneBBox(input, false) ?? sceneBBox(input, true));

  ops.forEach((op, index) => {
    const fail = (msg: string): never => {
      throw new OperationError(index, op.type, msg);
    };
    const resolve = (target: string) => keys.get(target) ?? target;
    const needPart = (target: string): Part => {
      const p = findPart(scene, resolve(target));
      if (!p) fail(`Part "${target}" does not exist.`);
      return p as Part;
    };
    const needRef = (target: string): ReferenceVolume => {
      const r = findReference(scene, resolve(target));
      if (!r) fail(`Reference volume "${target}" does not exist.`);
      return r as ReferenceVolume;
    };
    const mint = (prefix: string) => {
      scene.seq += 1;
      return `${prefix}_${scene.seq}`;
    };
    const claimKey = (key: string, id: string) => {
      if (keys.has(key)) fail(`Key "${key}" is used twice.`);
      keys.set(key, id);
    };

    switch (op.type) {
      case "add_box":
      case "add_cylinder":
      case "add_sphere":
      case "add_cone":
      case "add_pipe":
      case "add_torus": {
        if (scene.parts.length >= LIMITS.maxParts) fail(`A scene can hold at most ${LIMITS.maxParts} parts.`);
        const id = mint("part");
        claimKey(op.key, id);
        const shape: Part["shape"] =
          op.type === "add_box"
            ? { kind: "box", size: { ...op.size } }
            : op.type === "add_cylinder"
              ? { kind: "cylinder", radius: op.radius, height: op.height, axis: op.axis }
              : op.type === "add_sphere"
                ? { kind: "sphere", radius: op.radius }
                : op.type === "add_cone"
                  ? { kind: "cone", bottomRadius: op.bottomRadius, topRadius: op.topRadius, height: op.height, axis: op.axis }
                  : op.type === "add_pipe"
                    ? { kind: "pipe", outerRadius: op.outerRadius, innerRadius: op.innerRadius, height: op.height, axis: op.axis }
                    : { kind: "torus", majorRadius: op.majorRadius, tubeRadius: op.tubeRadius, axis: op.axis };
        const part: Part = {
          id,
          name: uniqueName(scene, op.name),
          shape,
          position: { ...op.position },
          edges: [],
          features: [],
        };
        scene.parts.push(part);
        touched.add(id);
        changes.push(`Added ${part.name} (${describeShape(part.shape)})`);
        break;
      }
      case "move": {
        if (op.distance === 0) fail("Move distance must not be zero.");
        const id = resolve(op.target);
        const part = findPart(scene, id);
        if (part) {
          const before = part.position[op.axis];
          part.position[op.axis] = round(before + op.distance);
          const dir = inwardLabel(startCentre, op.axis, before, part.position[op.axis]);
          changes.push(`${part.name} moved ${mm(Math.abs(op.distance))} mm ${dir}(${SIGN_LABEL(op.axis, op.distance)})`);
          touched.add(part.id);
        } else {
          const ref = needRef(op.target);
          ref.position[op.axis] = round(ref.position[op.axis] + op.distance);
          changes.push(`${ref.name} moved ${mm(Math.abs(op.distance))} mm (${SIGN_LABEL(op.axis, op.distance)})`);
          touchedRefs.add(ref.id);
        }
        break;
      }
      case "set_position": {
        const id = resolve(op.target);
        const part = findPart(scene, id);
        const obj = part ?? needRef(op.target);
        obj.position = { ...op.position };
        changes.push(`${obj.name} placed at (${mm(op.position.x)}, ${mm(op.position.y)}, ${mm(op.position.z)}) mm`);
        if (part) touched.add(part.id);
        else touchedRefs.add(obj.id);
        break;
      }
      case "resize": {
        const part = needPart(op.target);
        const shape = part.shape;
        let axis: Axis | null = null;
        let before: number;
        if (shape.kind === "box") {
          if (!(op.dimension === "width" || op.dimension === "depth" || op.dimension === "height")) {
            fail(`${part.name} is a box; resize width, depth or height instead.`);
          }
          const dim = op.dimension as "width" | "depth" | "height";
          axis = DIM_AXIS[dim];
          before = shape.size[dim];
          shape.size[dim] = op.value;
        } else if (shape.kind === "sphere") {
          if (op.dimension !== "radius") fail(`${part.name} is a sphere; resize its radius instead.`);
          before = shape.radius;
          shape.radius = op.value;
        } else if (shape.kind === "cylinder") {
          if (!(op.dimension === "radius" || op.dimension === "height")) fail(`${part.name} is a cylinder; resize radius or height instead.`);
          const dim = op.dimension as "radius" | "height";
          before = shape[dim];
          shape[dim] = op.value;
          if (dim === "height") axis = shape.axis;
        } else if (shape.kind === "cone") {
          if (!(op.dimension === "bottomRadius" || op.dimension === "topRadius" || op.dimension === "height")) fail(`${part.name} is a cone; resize bottomRadius, topRadius or height.`);
          const dim = op.dimension as "bottomRadius" | "topRadius" | "height";
          before = shape[dim];
          shape[dim] = op.value;
          if (dim === "height") axis = shape.axis;
        } else if (shape.kind === "pipe") {
          if (!(op.dimension === "outerRadius" || op.dimension === "innerRadius" || op.dimension === "height")) fail(`${part.name} is a pipe; resize outerRadius, innerRadius or height.`);
          const dim = op.dimension as "outerRadius" | "innerRadius" | "height";
          before = shape[dim];
          shape[dim] = op.value;
          if (dim === "height") axis = shape.axis;
        } else {
          if (!(op.dimension === "majorRadius" || op.dimension === "tubeRadius")) fail(`${part.name} is a torus; resize majorRadius or tubeRadius.`);
          const dim = op.dimension as "majorRadius" | "tubeRadius";
          before = shape[dim];
          shape[dim] = op.value;
        }
        if (axis && op.anchor !== "center") {
          const delta = op.value - before;
          const shift = (op.anchor === "min" ? delta : -delta) / 2;
          part.position[axis] = round(part.position[axis] + shift);
          // Features stay put in the world when a face is anchored.
          for (const f of part.features) f.offset[axis] = round(f.offset[axis] - shift);
        }
        changes.push(`${part.name} ${op.dimension} ${mm(before)} → ${mm(op.value)} mm`);
        touched.add(part.id);
        break;
      }
      case "edge_treatment": {
        const part = needPart(op.target);
        part.edges = part.edges.filter((e) => e.selector !== op.selector);
        const label = op.selector === "vertical" ? "vertical edges" : `${op.selector} edges`;
        if (op.style === "none" || op.size === 0) {
          changes.push(`Removed edge treatment from ${label} of ${part.name}`);
        } else {
          part.edges.push({ selector: op.selector, style: op.style, size: op.size });
          part.edges.sort((a, b) => EDGE_ORDER[a.selector] - EDGE_ORDER[b.selector]);
          changes.push(`${op.style === "round" ? "Rounded" : "Chamfered"} ${label} of ${part.name} (${mm(op.size)} mm)`);
        }
        touched.add(part.id);
        break;
      }
      case "cut_rect": {
        const part = needPart(op.target);
        addFeature(part, {
          id: mint("feat"),
          kind: "rect_cut",
          name: op.name,
          size: { ...op.size },
          offset: sub(op.center, part.position),
          source: null,
        }, fail);
        changes.push(`Cut ${op.name} ${mm(op.size.width)} × ${mm(op.size.depth)} × ${mm(op.size.height)} mm in ${part.name}`);
        touched.add(part.id);
        break;
      }
      case "cut_hole": {
        const part = needPart(op.target);
        const ext = shapeExtents(part.shape)[op.axis];
        if (op.depth !== null && op.depth >= ext - EPS) {
          fail(`A ${mm(op.depth)} mm deep hole would go through ${part.name} (${mm(ext)} mm along ${op.axis.toUpperCase()}); use a through hole.`);
        }
        const offset = sub(op.center, part.position);
        offset[op.axis] = 0;
        addFeature(part, {
          id: mint("feat"),
          kind: "hole",
          name: op.name,
          radius: op.radius,
          axis: op.axis,
          offset,
          depth: op.depth,
        }, fail);
        changes.push(
          `Cut ${op.name} Ø${mm(op.radius * 2)} mm ${op.depth === null ? "through" : `${mm(op.depth)} mm deep in`} ${part.name} along ${op.axis.toUpperCase()}`,
        );
        touched.add(part.id);
        break;
      }
      case "cut_from_reference": {
        const part = needPart(op.target);
        const ref = needRef(op.reference);
        const cut = cutoutFor(part, ref, op.margin);
        if (!cut) fail(`${part.name} is more than ${mm(op.margin)} mm from ${ref.name}, so there is nothing to cut.`);
        const { center, size } = cut as { center: Vec3; size: Vec3 };
        addFeature(part, {
          id: mint("feat"),
          kind: "rect_cut",
          name: `${ref.name} opening`.slice(0, LIMITS.maxNameLength),
          size: { width: size.x, depth: size.y, height: size.z },
          offset: sub(center, part.position),
          source: { referenceId: ref.id },
        }, fail);
        changes.push(
          `Cut a ${mm(size.x)} × ${mm(size.y)} × ${mm(size.z)} mm opening in ${part.name} to clear ${ref.name}` +
            (op.margin > 0 ? ` (+${mm(op.margin)} mm margin)` : ""),
        );
        touched.add(part.id);
        break;
      }
      case "remove_feature": {
        const part = needPart(op.target);
        const f = part.features.find((x) => x.id === op.feature);
        if (!f) fail(`${part.name} has no feature "${op.feature}".`);
        part.features = part.features.filter((x) => x.id !== op.feature);
        changes.push(`Removed ${(f as Feature).name} from ${part.name}`);
        touched.add(part.id);
        break;
      }
      case "remove_part": {
        const part = needPart(op.target);
        scene.parts = scene.parts.filter((p) => p.id !== part.id);
        touched.delete(part.id);
        removed.add(part.id);
        changes.push(`Removed ${part.name}`);
        break;
      }
      case "rename": {
        const id = resolve(op.target);
        const obj = findPart(scene, id) ?? needRef(op.target);
        const before = obj.name;
        obj.name = op.name;
        changes.push(`Renamed ${before} to ${op.name}`);
        break;
      }
      case "add_reference": {
        if (scene.references.length >= LIMITS.maxReferences) {
          fail(`A scene can hold at most ${LIMITS.maxReferences} reference volumes.`);
        }
        const id = mint("ref");
        claimKey(op.key, id);
        const ref: ReferenceVolume = {
          id,
          name: op.name,
          kind: op.kind,
          size: { ...op.size },
          position: { ...op.position },
        };
        // Stored values are rounded to 1 µm; a value that rounds to 0 is no requirement at all.
        const req = round(op.requiredClearance ?? 0);
        if (req > 0) {
          if (op.kind !== "clearance") fail(`Required clearance applies to clearance volumes; ${op.name} is a reference object.`);
          ref.requiredClearance = req;
        }
        scene.references.push(ref);
        touchedRefs.add(id);
        changes.push(
          `Added ${op.kind === "object" ? "reference object" : "clearance volume"} ${op.name} ${mm(op.size.width)} × ${mm(op.size.depth)} × ${mm(op.size.height)} mm` +
            (req > 0 ? `, ${mm(req)} mm required clearance` : ""),
        );
        break;
      }
      case "edit_reference": {
        const ref = needRef(op.target);
        const reqChange = op.requiredClearance === undefined || op.requiredClearance === null ? null : round(op.requiredClearance);
        if (!op.size && !op.position && !op.kind && reqChange === null) fail(`Nothing to change on ${ref.name}.`);
        const parts: string[] = [];
        if (op.size) {
          ref.size = { ...op.size };
          parts.push(`size ${mm(op.size.width)} × ${mm(op.size.depth)} × ${mm(op.size.height)} mm`);
        }
        if (op.position) {
          ref.position = { ...op.position };
          parts.push(`position (${mm(op.position.x)}, ${mm(op.position.y)}, ${mm(op.position.z)}) mm`);
        }
        if (op.kind) {
          ref.kind = op.kind;
          parts.push(op.kind === "object" ? "kind reference object" : "kind clearance volume");
          if (op.kind === "object" && (ref.requiredClearance ?? 0) > 0 && reqChange === null) {
            // Objects use contact tolerance only; say so instead of silently keeping an unused value.
            delete ref.requiredClearance;
            parts.push("required clearance removed (reference objects have none)");
          }
        }
        if (reqChange !== null) {
          const before = ref.requiredClearance ?? 0;
          if (reqChange > 0 && ref.kind !== "clearance") {
            fail(`Required clearance applies to clearance volumes; ${ref.name} is a reference object.`);
          }
          if (reqChange > 0) ref.requiredClearance = reqChange;
          else delete ref.requiredClearance;
          parts.push(`required clearance ${mm(before)} → ${mm(reqChange)} mm`);
        }
        touchedRefs.add(ref.id);
        changes.push(`${ref.name}: ${parts.join(", ")}`);
        break;
      }
      case "remove_reference": {
        const ref = needRef(op.target);
        scene.references = scene.references.filter((r) => r.id !== ref.id);
        changes.push(`Removed ${ref.name}`);
        break;
      }
    }

    // Validate every part this operation touched against its own dimensions.
    for (const p of scene.parts) {
      if (touched.has(p.id)) validatePart(p, fail);
    }
    for (const r of scene.references) {
      if (touchedRefs.has(r.id)) validateBounds(referenceBBox(r), r.name, fail);
    }
  });

  return {
    scene,
    changes,
    touchedParts: [...touched].filter((id) => findPart(scene, id)),
    removedParts: [...removed],
    touchedReferences: [...touchedRefs].filter((id) => findReference(scene, id)),
  };
}

const EDGE_ORDER: Record<EdgeTreatment["selector"], number> = { vertical: 0, top: 1, bottom: 2 };

function addFeature(part: Part, f: Feature, fail: (m: string) => never) {
  if (part.features.length >= LIMITS.maxFeaturesPerPart) {
    fail(`${part.name} already has ${LIMITS.maxFeaturesPerPart} cuts; remove one first.`);
  }
  part.features.push(f);
}

export function validatePart(part: Part, fail: (m: string) => never) {
  const ext = shapeExtents(part.shape);
  validateBounds(partBBox(part), part.name, fail);
  const shape = part.shape;
  if (shape.kind === "pipe" && shape.innerRadius >= shape.outerRadius - EPS) {
    fail(`${part.name}'s inner radius must be smaller than its outer radius.`);
  }
  if (shape.kind === "torus" && shape.tubeRadius >= shape.majorRadius - EPS) {
    fail(`${part.name}'s tube radius must be smaller than its major radius.`);
  }
  const sum = (sel: EdgeTreatment["selector"]) => part.edges.find((e) => e.selector === sel)?.size ?? 0;
  for (const e of part.edges) {
    if (shape.kind === "box") {
      const footprint = Math.min(shape.size.width, shape.size.depth);
      if (e.selector === "vertical" && e.size >= footprint / 2 - EPS) {
        fail(`A ${mm(e.size)} mm edge is too large for ${part.name}'s ${mm(shape.size.width)} × ${mm(shape.size.depth)} mm footprint (max ${mm(footprint / 2 - 0.05)} mm).`);
      }
      if (e.selector !== "vertical") {
        const limit = Math.min(footprint / 2 - sum("vertical"), shape.size.height - (sum("top") + sum("bottom") - e.size));
        if (e.size >= limit - EPS) {
          fail(`A ${mm(e.size)} mm ${e.selector} edge is too large for ${part.name} (max ${mm(Math.max(0, limit - 0.05))} mm).`);
        }
      }
    } else if (shape.kind === "cylinder") {
      if (shape.axis !== "z") fail(`Edge rounding is supported on Z-axis cylinders only; ${part.name} runs along ${shape.axis.toUpperCase()}.`);
      if (e.selector === "vertical") fail(`${part.name} is a cylinder: round its top or bottom rim instead.`);
      if (e.size >= shape.radius - EPS || sum("top") + sum("bottom") >= shape.height - EPS) {
        fail(`A ${mm(e.size)} mm rim is too large for ${part.name} (r ${mm(shape.radius)}, h ${mm(shape.height)} mm).`);
      }
    } else {
      fail(`Edge treatment is not supported on ${shape.kind} primitives; use a box or Z-axis cylinder.`);
    }
  }
  const pb = partBBox(part);
  for (const f of part.features) {
    const fb = featureBBox(part, f);
    let overlaps = true;
    for (const a of AXES) {
      if (fb.max[a] <= pb.min[a] + EPS || fb.min[a] >= pb.max[a] - EPS) overlaps = false;
    }
    if (!overlaps) fail(`${f.name} does not touch ${part.name}; check its position.`);
    if (f.kind === "hole" && f.radius * 2 >= Math.max(ext.x, ext.y, ext.z)) {
      fail(`${f.name} (Ø${mm(f.radius * 2)} mm) is larger than ${part.name}.`);
    }
  }
}

function validateBounds(b: BBox, name: string, fail: (m: string) => never) {
  for (const a of AXES) {
    if (Math.abs(b.min[a]) > LIMITS.maxCoord || Math.abs(b.max[a]) > LIMITS.maxCoord) {
      fail(`${name} would extend beyond the ±${LIMITS.maxCoord} mm workspace.`);
    }
  }
}

/** World-space bounding box of a feature (holes span the part along their axis when through). */
export function featureBBox(part: Part, f: Feature): BBox {
  const centre = add(part.position, f.offset);
  if (f.kind === "rect_cut") return boxBBox(centre, sizeToVec(f.size));
  const ext = shapeExtents(part.shape);
  const len = f.depth ?? ext[f.axis];
  const size: Vec3 = { x: f.radius * 2, y: f.radius * 2, z: f.radius * 2 };
  size[f.axis] = len;
  const c = { ...centre };
  c[f.axis] = f.depth === null ? part.position[f.axis] : part.position[f.axis] + ext[f.axis] / 2 - len / 2;
  return boxBBox(c, size);
}

/**
 * Opening that clears `ref` (+margin) through `part`. Runs through the part's thinnest axis and covers the volume's
 * box grown by `margin` on the other two axes. Any material left lies outside that grown box on at least one axis, so
 * its distance to the volume is at least `margin` (Fit Lab still measures the result on the built solid). Returns null
 * when the part's envelope does not come within `margin` of the volume.
 */
export function cutoutFor(part: Part, ref: ReferenceVolume, margin: number): { center: Vec3; size: Vec3 } | null {
  const pb = partBBox(part);
  const rb = referenceBBox(ref);
  // The part must come within `margin` of the volume (overlapping, touching or too close), or there is nothing to cut.
  for (const a of AXES) {
    if (Math.min(pb.max[a], rb.max[a] + margin) - Math.max(pb.min[a], rb.min[a] - margin) <= 0) return null;
  }
  const ext = shapeExtents(part.shape);
  const through = AXES.reduce((best, a) => (ext[a] < ext[best] ? a : best), "x" as Axis);
  const min: Vec3 = { x: 0, y: 0, z: 0 };
  const max: Vec3 = { x: 0, y: 0, z: 0 };
  for (const a of AXES) {
    if (a === through) {
      min[a] = pb.min[a] - 1;
      max[a] = pb.max[a] + 1;
    } else {
      min[a] = Math.max(rb.min[a] - margin, pb.min[a] - 1);
      max[a] = Math.min(rb.max[a] + margin, pb.max[a] + 1);
    }
  }
  const size = { x: round(max.x - min.x), y: round(max.y - min.y), z: round(max.z - min.z) };
  const center = { x: round((min.x + max.x) / 2), y: round((min.y + max.y) / 2), z: round((min.z + max.z) / 2) };
  return { center, size };
}

function uniqueName(scene: Scene, name: string): string {
  const taken = new Set(scene.parts.map((p) => p.name));
  if (!taken.has(name)) return name;
  for (let i = 2; i < 100; i++) {
    const n = `${name} ${i}`.slice(0, LIMITS.maxNameLength);
    if (!taken.has(n)) return n;
  }
  return name;
}

function inwardLabel(centre: Vec3 | null, axis: Axis, before: number, after: number): string {
  if (!centre) return "";
  const d0 = Math.abs(before - centre[axis]);
  const d1 = Math.abs(after - centre[axis]);
  if (Math.abs(d0 - d1) < EPS) return "";
  return d1 < d0 ? "inward " : "outward ";
}

function centreOf(b: BBox | null): Vec3 | null {
  if (!b) return null;
  return { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2 };
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: round(a.x - b.x), y: round(a.y - b.y), z: round(a.z - b.z) };
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

/** Round to 1 µm to keep stored numbers clean. */
export function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export { AXIS_DIM };
