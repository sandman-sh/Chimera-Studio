// Guided demo tour: pure helpers so the steps work the same for live AI, the offline planner and hand-built scenes.
import type { RevisionSummary } from "./api.ts";
import type { FitReport } from "./fit.ts";
import type { Operation } from "./operations.ts";
import { AXES, type Axis, type Scene, findPart, mm, partBBox, referenceBBox, sceneBBox } from "./scene.ts";

export type CollisionCandidate = {
  partId: string;
  partName: string;
  referenceId: string;
  referenceName: string;
  axis: Axis;
  /** Signed move in mm that pushes the part ~3 mm into the clearance volume. */
  distance: number;
  /** Current gap in mm along `axis`. */
  gap: number;
  /** True when the move points toward the centre of the parts (the word the demo prompt uses). */
  inward: boolean;
  /**
   * "move" slides the part (walls approach sideways). "extend" grows a box toward the volume while its far face stays
   * put, so a part approaching vertically (a rib under an arm) stays attached to what it hangs from.
   */
  mode: "move" | "extend";
};

/**
 * Finds the part closest to a clearance volume that is separated from it along exactly one axis, so a single move
 * along that axis creates a real overlap. This only picks a demo edit; Fit Lab still decides the result with Forma.
 */
export function collisionCandidate(scene: Scene, fit: FitReport | null): CollisionCandidate | null {
  const clearPairs = new Set(fit?.pairs.filter((p) => p.status === "clear").map((p) => `${p.partId}|${p.referenceId}`));
  const centre = sceneBBox(scene, false);
  const out: CollisionCandidate[] = [];
  for (const part of scene.parts) {
    const pb = partBBox(part);
    for (const ref of scene.references) {
      if (ref.kind !== "clearance") continue;
      if (fit && !clearPairs.has(`${part.id}|${ref.id}`)) continue;
      const rb = referenceBBox(ref);
      const separated = AXES.filter((a) => Math.min(pb.max[a], rb.max[a]) - Math.max(pb.min[a], rb.min[a]) <= 0);
      if (separated.length !== 1) continue;
      const axis = separated[0];
      const sign = rb.min[axis] >= pb.max[axis] ? 1 : -1;
      const gap = sign > 0 ? rb.min[axis] - pb.max[axis] : pb.min[axis] - rb.max[axis];
      const extent = pb.max[axis] - pb.min[axis];
      const distance = sign * round1(gap + Math.min(3, extent * 0.75));
      let inward = false;
      if (centre) {
        const c = (centre.min[axis] + centre.max[axis]) / 2;
        const p = (pb.min[axis] + pb.max[axis]) / 2;
        inward = Math.abs(p + distance - c) < Math.abs(p - c);
      }
      const mode = axis === "z" && part.shape.kind === "box" ? "extend" : "move";
      out.push({ partId: part.id, partName: part.name, referenceId: ref.id, referenceName: ref.name, axis, distance, gap: round1(gap), inward, mode });
    }
  }
  // Prefer sideways moves (walls) over lifting a base plate into the volume, then the smallest gap.
  out.sort((a, b) => Number(a.axis === "z") - Number(b.axis === "z") || a.gap - b.gap);
  return out[0] ?? null;
}

const DIR_WORD = { x: ["left", "right"], y: ["forward", "back"], z: ["down", "up"] } as const;

export function collisionPrompt(c: CollisionCandidate): string {
  const noun = /wall|lip/i.test(c.partName) ? "wall" : "part";
  if (c.mode === "extend") return `Extend this ${noun} ${DIR_WORD[c.axis][c.distance < 0 ? 0 : 1]} by ${Math.abs(c.distance)} mm.`;
  if (c.inward) return `Move this ${noun} inward by ${Math.abs(c.distance)} mm.`;
  const word = { x: c.distance < 0 ? "left" : "right", y: c.distance < 0 ? "forward" : "back", z: c.distance < 0 ? "down" : "up" }[c.axis];
  return `Move this ${noun} ${Math.abs(c.distance)} mm ${word}.`;
}

export type TourStepId = "example" | "build" | "fit" | "collide" | "repair" | "export";
export type TourStep = { id: TourStepId; done: boolean };

export function tourProgress(
  scene: Scene,
  history: RevisionSummary[],
  current: { fitStatus: RevisionSummary["fitStatus"] } | null,
  local: { fitChecked: boolean; exported: boolean },
): TourStep[] {
  // A "collision" is any failing revision: blocked, touching a clearance volume, or too close to a requirement.
  const failing = history.filter((h) => h.fitStatus !== "clear").map((h) => h.number);
  const firstBlocked = failing.length ? Math.min(...failing) : null;
  const repaired =
    firstBlocked !== null && current?.fitStatus === "clear" && history.some((h) => h.number > firstBlocked && h.fitStatus === "clear");
  const steps: TourStep[] = [
    { id: "example", done: scene.references.length > 0 || history.some((h) => h.kind === "example") },
    { id: "build", done: scene.parts.length > 0 || history.some((h) => h.number > 2 && h.kind !== "undo") },
    { id: "fit", done: local.fitChecked || firstBlocked !== null },
    { id: "collide", done: firstBlocked !== null },
    { id: "repair", done: repaired },
    { id: "export", done: local.exported },
  ];
  return steps;
}

function round1(v: number) {
  return Math.round(v * 10) / 10;
}

/** The operation behind a collision candidate, for the non-AI "Preview without AI" path. */
export function collisionOperation(scene: Scene, c: CollisionCandidate): { op: Operation; summary: string } | null {
  const part = findPart(scene, c.partId);
  if (!part) return null;
  if (c.mode === "move") {
    return {
      op: { type: "move", target: c.partId, axis: c.axis, distance: c.distance },
      summary: `${c.partName} moved ${mm(Math.abs(c.distance))} mm into ${c.referenceName}`,
    };
  }
  if (part.shape.kind !== "box") return null;
  const dimension = c.axis === "x" ? "width" : c.axis === "y" ? "depth" : "height";
  return {
    op: {
      type: "resize",
      target: c.partId,
      dimension,
      value: Math.round((part.shape.size[dimension] + Math.abs(c.distance)) * 1000) / 1000,
      anchor: c.distance < 0 ? "max" : "min",
    },
    summary: `${c.partName} extended ${mm(Math.abs(c.distance))} mm ${DIR_WORD[c.axis][c.distance < 0 ? 0 : 1]} into ${c.referenceName}`,
  };
}
