// Deterministic planner used by automated tests and offline demos (AI_PROVIDER=fixture).
// It understands the demo prompts only, and says so for anything else. It goes through exactly the same
// validation, geometry and fit pipeline as the live provider.
import type { AiStatus } from "../../shared/api.ts";
import type { AiPlan, Operation } from "../../shared/operations.ts";
import { REPAIR_MARGIN_MM, isFailing, repairMargin } from "../../shared/fit.ts";
import {
  type Axis,
  type Part,
  type ReferenceVolume,
  type Scene,
  findPart,
  mm,
  referenceBBox,
  sceneBBox,
  shapeExtents,
} from "../../shared/scene.ts";
import type { AiProvider, PlanInput, PlanValidator } from "./provider.ts";
import { AiError } from "./provider.ts";

export class FixtureProvider implements AiProvider {
  status(): AiStatus {
    return { configured: true, provider: "fixture", model: "deterministic-demo", reason: null };
  }

  async plan(input: PlanInput, validate: PlanValidator): Promise<AiPlan> {
    const raw = fixturePlan(input);
    const checked = validate(raw);
    if ("plan" in checked) return checked.plan;
    throw new AiError("ai_invalid", checked.error);
  }
}

const clarify = (question: string): AiPlan => ({ kind: "clarify", summary: "Need one detail", question, operations: [] });

export function fixturePlan(input: PlanInput): AiPlan {
  const text = input.prompt.toLowerCase();
  const { scene } = input;
  const selected = input.selectedPartId ? findPart(scene, input.selectedPartId) : undefined;

  if (/\bbracket\b/.test(text) && /\b(build|make|create|design)\b/.test(text)) {
    return bracketPlan(scene);
  }
  if (/\b(mount|cradle|holder)\b/.test(text) && /\b(build|make|create|design)\b/.test(text)) {
    return mountPlan(scene);
  }

  const extend = /\bextend\b.*?\b(down|up|left|right|forward|back)\b.*?(\d+(?:\.\d+)?)\s*mm/.exec(text)
    ?? /\bextend\b.*?(\d+(?:\.\d+)?)\s*mm\s*\b(down|up|left|right|forward|back)\b/.exec(text);
  if (/\bextend\b/.test(text)) {
    if (!extend) return clarify("Which way should it extend (up, down, left, right, forward or back), and by how many millimetres?");
    const [dirWord, amount] = /\d/.test(extend[1]) ? [extend[2], Number(extend[1])] : [extend[1], Number(extend[2])];
    if (!selected) return clarify("Which part should extend? Select it in the scene tree or viewport.");
    const plan = extendPlan(selected, dirWord as ExtendDir, amount);
    if (!plan) return clarify(`${selected.name} can only be extended along its own length; use the inspector for other sizes.`);
    return plan;
  }

  const move = /\bmove\b.*?\b(inward|outward|in|out|left|right|up|down|forward|back)\b.*?(-?\d+(?:\.\d+)?)\s*mm/.exec(text)
    ?? /\bmove\b.*?(-?\d+(?:\.\d+)?)\s*mm\s*\b(inward|outward|in|out|left|right|up|down|forward|back)\b/.exec(text);
  if (/\bmove\b/.test(text)) {
    if (!move) return clarify("How far should it move, in millimetres, and in which direction?");
    const [dirWord, amount] = /\d/.test(move[1]) ? [move[2], Number(move[1])] : [move[1], Number(move[2])];
    if (!selected) return clarify("Which part should move? Select it in the scene tree or viewport.");
    const { axis, sign } = direction(scene, selected.id, dirWord);
    return {
      kind: "proposal",
      summary: `${selected.name} moved ${mm(amount)} mm ${dirWord === "in" ? "inward" : dirWord === "out" ? "outward" : dirWord}`,
      question: null,
      operations: [{ type: "move", target: selected.id, axis, distance: sign * amount }],
    };
  }

  if (/\b(cut|opening|clear|fix|notch)\b/.test(text)) {
    const failing = input.fit?.pairs.filter(isFailing) ?? [];
    const pair = failing.find((p) => p.partId === selected?.id) ?? failing[0];
    if (!pair) return clarify("Every part meets its clearance right now. Which part and opening size do you want?");
    const ref = scene.references.find((r) => r.id === pair.referenceId);
    const margin = ref ? repairMargin(ref) : REPAIR_MARGIN_MM;
    return {
      kind: "proposal",
      summary: `Cut an opening in ${pair.partName} to clear ${pair.referenceName} by ${mm(margin)} mm`,
      question: null,
      operations: [{ type: "cut_from_reference", target: pair.partId, reference: pair.referenceId, margin }],
    };
  }

  const round = /\b(round|fillet)\b.*?(\d+(?:\.\d+)?)\s*mm/.exec(text);
  if (round) {
    if (!selected) return clarify("Which part should be rounded? Select it first.");
    return {
      kind: "proposal",
      summary: `Rounded the vertical edges of ${selected.name}`,
      question: null,
      operations: [{ type: "edge_treatment", target: selected.id, selector: "vertical", style: "round", size: Number(round[2]) }],
    };
  }

  return clarify(
    "The offline demo planner only understands: build a mount, cradle or shelf bracket for the example, move or extend the selected part by N mm, cut an opening to fix a failing fit, and round edges by N mm.",
  );
}

function direction(scene: Scene, partId: string, word: string): { axis: Axis; sign: 1 | -1 } {
  const part = findPart(scene, partId)!;
  switch (word) {
    case "left": return { axis: "x", sign: -1 };
    case "right": return { axis: "x", sign: 1 };
    case "forward": return { axis: "y", sign: -1 };
    case "back": return { axis: "y", sign: 1 };
    case "up": return { axis: "z", sign: 1 };
    case "down": return { axis: "z", sign: -1 };
  }
  const ext = shapeExtents(part.shape);
  const axis = (["x", "y"] as Axis[]).reduce((a, b) => (ext[b] < ext[a] ? b : a), "x");
  const bounds = sceneBBox(scene, false)!;
  const centre = (bounds.min[axis] + bounds.max[axis]) / 2;
  const towardCentre: 1 | -1 = part.position[axis] > centre ? -1 : 1;
  const inward = word === "inward" || word === "in";
  return { axis, sign: inward ? towardCentre : (-towardCentre as 1 | -1) };
}

const WALL = 4;
const GAP = 1;
const BASE = 4;

/**
 * A desk mount around the first reference object: base plate, a far end wall, two side walls along the object,
 * and a low lip beyond the clearance volume so the cable end stays open.
 */
export function mountPlan(scene: Scene): AiPlan {
  const hub = scene.references.find((r) => r.kind === "object");
  if (!hub) return clarify("Add the object to hold as a reference object first (its width, depth and height in mm).");
  const cable: ReferenceVolume | undefined = scene.references.find((r) => r.kind === "clearance");
  const H = referenceBBox(hub);
  const hc = hub.position;

  // Which horizontal side the cable is on.
  let A: "x" | "y" = "x";
  let s: 1 | -1 = 1;
  if (cable) {
    const dx = cable.position.x - hc.x;
    const dy = cable.position.y - hc.y;
    A = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
    s = (A === "x" ? dx : dy) >= 0 ? 1 : -1;
  }
  const B: "x" | "y" = A === "x" ? "y" : "x";
  const C = cable ? referenceBBox(cable) : null;

  const hubNear = s > 0 ? H.max[A] : H.min[A]; // hub face on the cable side
  const hubFar = s > 0 ? H.min[A] : H.max[A];
  const farOuter = hubFar - s * (GAP + WALL);
  const nearOuter = C ? (s > 0 ? C.max[A] : C.min[A]) + s * (GAP + WALL) : hubNear + s * (GAP + WALL);
  const bMin = Math.min(H.min[B], C ? C.min[B] : Infinity) - GAP - WALL;
  const bMax = Math.max(H.max[B], C ? C.max[B] : -Infinity) + GAP + WALL;
  const zBase = H.min.z - BASE;
  const zTop = H.max.z;
  const bMid = (bMin + bMax) / 2;

  const names = sideNames(A, s);
  const box = (key: string, name: string, aMin: number, aMax: number, b0: number, b1: number, z0: number, z1: number): Operation => {
    const lo = Math.min(aMin, aMax);
    const hi = Math.max(aMin, aMax);
    const size = A === "x"
      ? { width: hi - lo, depth: b1 - b0, height: z1 - z0 }
      : { width: b1 - b0, depth: hi - lo, height: z1 - z0 };
    const ca = (lo + hi) / 2;
    const cb = (b0 + b1) / 2;
    const position = A === "x" ? { x: ca, y: cb, z: (z0 + z1) / 2 } : { x: cb, y: ca, z: (z0 + z1) / 2 };
    return { type: "add_box", key, name, size: roundSize(size), position: roundVec(position) };
  };

  const ops: Operation[] = [
    box("base", "Base plate", farOuter, nearOuter, bMin, bMax, zBase, H.min.z),
    box("far", names.far, farOuter, farOuter + s * WALL, bMin, bMax, zBase, zTop),
    box("side_a", names.sideMin, farOuter, hubNear, bMin, bMin + WALL, zBase, zTop),
    box("side_b", names.sideMax, farOuter, hubNear, bMax - WALL, bMax, zBase, zTop),
  ];
  if (C) {
    // Low lip beyond the cable space: 4 mm above the base, 1 mm clear of the cable space.
    ops.push(box("lip", names.near, nearOuter - s * WALL, nearOuter, bMin, bMax, zBase, H.min.z + 4));
  }
  ops.push({ type: "edge_treatment", target: "base", selector: "vertical", style: "round", size: 3 });
  const len = Math.abs(H.max[A] - H.min[A]);
  const holes = [hc[A] - len / 3, hc[A] + len / 3];
  holes.forEach((a, i) => {
    const center = A === "x" ? { x: a, y: bMid, z: zBase + BASE / 2 } : { x: bMid, y: a, z: zBase + BASE / 2 };
    ops.push({ type: "cut_hole", target: "base", name: `Screw hole ${i + 1}`, radius: 2.25, axis: "z", center: roundVec(center), depth: null });
  });
  return {
    kind: "proposal",
    summary: C
      ? `Desk mount around ${hub.name}: base, three walls and a low lip so the ${cable!.name} end stays open`
      : `Desk mount around ${hub.name}: base plate and four walls`,
    question: null,
    operations: ops,
  };
}

function sideNames(A: "x" | "y", s: 1 | -1) {
  if (A === "x") {
    return s > 0
      ? { far: "Left wall", near: "Right wall", sideMin: "Front wall", sideMax: "Back wall" }
      : { far: "Right wall", near: "Left wall", sideMin: "Front wall", sideMax: "Back wall" };
  }
  return s > 0
    ? { far: "Front wall", near: "Back wall", sideMin: "Left wall", sideMax: "Right wall" }
    : { far: "Back wall", near: "Front wall", sideMin: "Left wall", sideMax: "Right wall" };
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
function roundVec(v: { x: number; y: number; z: number }) {
  return { x: r3(v.x), y: r3(v.y), z: r3(v.z) };
}
function roundSize(v: { width: number; depth: number; height: number }) {
  return { width: r3(v.width), depth: r3(v.depth), height: r3(v.height) };
}

type ExtendDir = "down" | "up" | "left" | "right" | "forward" | "back";
const EXTEND: Record<ExtendDir, { axis: Axis; anchor: "min" | "max" }> = {
  down: { axis: "z", anchor: "max" },
  up: { axis: "z", anchor: "min" },
  left: { axis: "x", anchor: "max" },
  right: { axis: "x", anchor: "min" },
  forward: { axis: "y", anchor: "max" },
  back: { axis: "y", anchor: "min" },
};

/** Grow a part toward one side while its opposite face stays where it is (so it stays attached to what it touches). */
export function extendPlan(part: Part, dir: ExtendDir, amount: number): AiPlan | null {
  const { axis, anchor } = EXTEND[dir];
  const s = part.shape;
  let dimension: "width" | "depth" | "height";
  let current: number;
  if (s.kind === "box") {
    dimension = axis === "x" ? "width" : axis === "y" ? "depth" : "height";
    current = s.size[dimension];
  } else if ((s.kind === "cylinder" || s.kind === "cone" || s.kind === "pipe") && s.axis === axis) {
    dimension = "height";
    current = s.height;
  } else return null;
  return {
    kind: "proposal",
    summary: `${part.name} extended ${mm(amount)} mm ${dir}`,
    question: null,
    operations: [{ type: "resize", target: part.id, dimension, value: r3(current + amount), anchor }],
  };
}

/**
 * Shelf bracket for the shelf-bracket example: a wall plate with screw holes, an arm under the shelf with screws up
 * into it, and a support rib in the corner. The wall screw sits on the clearance volume's axis so the driver path runs
 * straight through the plate's hole.
 */
export function bracketPlan(scene: Scene): AiPlan {
  const shelf = scene.references.find((r) => r.kind === "object");
  const path = scene.references.find((r) => r.kind === "clearance");
  if (!shelf || !path) return clarify("Load the shelf bracket example first: it needs the shelf board and the screwdriver path.");
  const B = referenceBBox(shelf);
  const P = referenceBBox(path);
  const cx = (P.min.x + P.max.x) / 2;
  const screwZ = (P.min.z + P.max.z) / 2;
  const wallY = B.max.y; // the shelf's back edge sits against the wall
  const W = 30;
  const T = 5;
  const armLen = Math.min(125, B.max.y - B.min.y - 25);
  const legTop = B.min.z;
  const ops: Operation[] = [
    { type: "add_box", key: "plate", name: "Wall plate", size: { width: W, depth: T, height: legTop }, position: { x: cx, y: wallY - T / 2, z: legTop / 2 } },
    { type: "add_box", key: "arm", name: "Shelf arm", size: { width: W, depth: armLen, height: T }, position: { x: cx, y: wallY - armLen / 2, z: legTop - T / 2 } },
    { type: "add_box", key: "rib", name: "Support rib", size: { width: 4, depth: 41, height: 41 }, position: { x: cx, y: wallY - T - 41 / 2 + 1, z: legTop - T - 41 / 2 + 1 } },
    { type: "cut_hole", target: "plate", name: "Wall screw", radius: 6, axis: "y", center: { x: cx, y: wallY, z: screwZ }, depth: null },
    { type: "cut_hole", target: "plate", name: "Lower wall screw", radius: 2.5, axis: "y", center: { x: cx, y: wallY, z: 15 }, depth: null },
    { type: "cut_hole", target: "arm", name: "Shelf screw 1", radius: 2, axis: "z", center: { x: cx, y: wallY - 40, z: legTop - T / 2 }, depth: null },
    { type: "cut_hole", target: "arm", name: "Shelf screw 2", radius: 2, axis: "z", center: { x: cx, y: wallY - armLen + 20, z: legTop - T / 2 }, depth: null },
    { type: "edge_treatment", target: "arm", selector: "vertical", style: "round", size: 3 },
  ];
  return {
    kind: "proposal",
    summary: `Shelf bracket under ${shelf.name}: wall plate, ${mm(armLen)} mm arm and a support rib, with the ${path.name} left open`,
    question: null,
    operations: ops.map((o) => roundOp(o)),
  };
}

function roundOp(o: Operation): Operation {
  if (o.type === "add_box") return { ...o, size: roundSize(o.size), position: roundVec(o.position) };
  if (o.type === "cut_hole") return { ...o, center: roundVec(o.center) };
  return o;
}
