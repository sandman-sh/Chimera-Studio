// Scene -> Forma-Pipe. Every statement comes from a template here; model output never becomes code.
// Only validated IDs (ID_PATTERN) and finite numbers are interpolated.
import {
  AXES,
  ID_PATTERN,
  type Feature,
  type Part,
  type ReferenceVolume,
  type Scene,
  formaPartName,
  formaRefName,
  partBBox,
  shapeExtents,
} from "../../shared/scene.ts";
import { featureBBox } from "../../shared/apply.ts";

export type BuildStep = {
  /** Human-readable label used in error messages: "Cut Cable opening in Right wall". */
  label: string;
  code: string;
  partId: string | null;
};

export const MAX_STEPS = 900;
export const MAX_SCRIPT_BYTES = 200_000;
const CYL_SEGS = 48;
const HOLE_SEGS = 32;

export function num(v: number): string {
  if (!Number.isFinite(v)) throw new Error(`non-finite number in geometry: ${v}`);
  const s = (Math.round(v * 10000) / 10000).toFixed(4).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
}

function vec(v: { x: number; y: number; z: number }): string {
  return `(${num(v.x)}, ${num(v.y)}, ${num(v.z)})`;
}

function ident(id: string): string {
  if (!ID_PATTERN.test(id)) throw new Error(`invalid id: ${id}`);
  return id;
}

export function partSteps(part: Part): BuildStep[] {
  const n = formaPartName(ident(part.id));
  const steps: BuildStep[] = [];
  const s = part.shape;
  let primitive: string;
  if (s.kind === "box") {
    primitive = `box(${num(s.size.width)}, ${num(s.size.depth)}, ${num(s.size.height)}, at=${vec(part.position)})`;
  } else if (s.kind === "cylinder") {
    primitive = `cyl(${num(s.radius)}, ${num(s.height)}, segs=${CYL_SEGS}, axis=${s.axis}, at=${vec(part.position)})`;
  } else if (s.kind === "sphere") {
    primitive = `sphere(${num(s.radius)}, segs=${CYL_SEGS}, at=${vec(part.position)})`;
  } else if (s.kind === "cone") {
    primitive = `cone(${num(s.bottomRadius)}, ${num(s.topRadius)}, ${num(s.height)}, segs=${CYL_SEGS}, axis=${s.axis}, at=${vec(part.position)})`;
  } else if (s.kind === "pipe") {
    primitive = `pipe(${num(s.outerRadius)}, ${num(s.innerRadius)}, ${num(s.height)}, segs=${CYL_SEGS}, axis=${s.axis}, at=${vec(part.position)})`;
  } else {
    const rot = s.axis === "x" ? ", rot=(0, 90, 0)" : s.axis === "y" ? ", rot=(90, 0, 0)" : "";
    primitive = `torus(${num(s.majorRadius)}, ${num(s.tubeRadius)}, segs=${CYL_SEGS}${rot}, at=${vec(part.position)})`;
  }
  steps.push({ label: `Create ${part.name}`, code: `${n} = ${primitive}`, partId: part.id });
  for (const e of part.edges) {
    const selector = e.selector === "vertical" ? "vertical" : e.selector === "top" ? "top_rim" : "bottom_rim";
    const segs = e.style === "round" ? 4 : 1;
    steps.push({
      label: `${e.style === "round" ? "Round" : "Chamfer"} ${e.selector} edges of ${part.name}`,
      code: `${n} = ${n} | bevel(${selector}, ${num(e.size)}, segs=${segs})`,
      partId: part.id,
    });
  }
  for (const f of part.features) {
    steps.push({ label: `Cut ${f.name} in ${part.name}`, code: `${n} = ${n} | cut(${cutter(part, f)})`, partId: part.id });
  }
  return steps;
}

/** Cutter primitive. Faces that would be coplanar with the part's outer faces are pushed 1 mm outside. */
export function cutter(part: Part, f: Feature): string {
  const pb = partBBox(part);
  const fb = featureBBox(part, f);
  if (f.kind === "hole") {
    const ext = shapeExtents(part.shape);
    const along = f.axis;
    const centre = { x: (fb.min.x + fb.max.x) / 2, y: (fb.min.y + fb.max.y) / 2, z: (fb.min.z + fb.max.z) / 2 };
    let len: number;
    if (f.depth === null) {
      len = ext[along] + 2;
      centre[along] = part.position[along];
    } else {
      len = f.depth + 1;
      centre[along] = pb.max[along] - f.depth / 2 + 0.5;
    }
    return `cyl(${num(f.radius)}, ${num(len)}, segs=${HOLE_SEGS}, axis=${along}, at=${vec(centre)})`;
  }
  const min = { ...fb.min };
  const max = { ...fb.max };
  for (const a of AXES) {
    if (Math.abs(min[a] - pb.min[a]) < 0.01) min[a] = pb.min[a] - 1;
    if (Math.abs(max[a] - pb.max[a]) < 0.01) max[a] = pb.max[a] + 1;
  }
  const size = { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z };
  const centre = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
  return `box(${num(size.x)}, ${num(size.y)}, ${num(size.z)}, at=${vec(centre)})`;
}

export function referenceStep(ref: ReferenceVolume): BuildStep {
  const n = formaRefName(ident(ref.id));
  return {
    label: `Place ${ref.name}`,
    code: `${n} = box(${num(ref.size.width)}, ${num(ref.size.depth)}, ${num(ref.size.height)}, at=${vec(ref.position)})`,
    partId: null,
  };
}

export function compileParts(scene: Scene): BuildStep[] {
  const steps = scene.parts.flatMap(partSteps);
  guard(steps);
  return steps;
}

export function compileReferences(scene: Scene): BuildStep[] {
  return scene.references.map(referenceStep);
}

/** Union of all parts into one printable body; null for an empty scene. */
export function unionStep(scene: Scene, bodyName: string): BuildStep | null {
  if (!/^[a-z][a-z0-9_]*$/.test(bodyName)) throw new Error("invalid body name");
  if (scene.parts.length === 0) return null;
  const [first, ...rest] = scene.parts.map((p) => formaPartName(p.id));
  return {
    label: "Merge parts into one printable body",
    code: `${bodyName} = ${first}${rest.map((r) => ` | add(${r})`).join("")}`,
    partId: null,
  };
}

/** The whole script as one text, for logs and the README demo. */
export function scriptText(scene: Scene): string {
  return ['units("mm")', ...compileParts(scene).map((s) => s.code)].join("\n");
}

function guard(steps: BuildStep[]) {
  if (steps.length > MAX_STEPS) throw new Error(`scene too large to build (${steps.length} steps)`);
  const bytes = steps.reduce((n, s) => n + s.code.length + 1, 0);
  if (bytes > MAX_SCRIPT_BYTES) throw new Error("scene script too large to build");
}
