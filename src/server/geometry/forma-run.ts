// Runs builds, Fit Lab and exports against a Forma session. Executed inside the geometry worker.
import type { FormaEngine, FormaSession } from "forma-3d";
import {
  FIT_METHOD,
  FIT_TOLERANCE_MM,
  type FitPair,
  type FitReport,
  classify,
  requiredClearanceOf,
  pairMessage,
  roomStatus,
} from "../../shared/fit.ts";
import { type BBox, type Scene, formaPartName, formaRefName, partBBox, referenceBBox } from "../../shared/scene.ts";
import { type BuildStep, compileParts, compileReferences, unionStep } from "./compile.ts";
import type { BuildOutput, ExportFormat, ExportOutput, JobFailure, PartStats } from "./types.ts";

export const MAX_OUTPUT_BYTES = 25 * 1024 * 1024;

class StepError extends Error {
  readonly step: BuildStep;
  constructor(step: BuildStep, message: string) {
    super(message);
    this.step = step;
  }
}

function runSteps(session: FormaSession, steps: BuildStep[]) {
  for (const step of steps) {
    let ok = false;
    let msg = "";
    try {
      const obs = session.eval(step.code, { strict: true });
      ok = obs.ok !== false;
      if (!ok) msg = obs.warnings?.join("; ") || "invalid solid";
    } catch (e) {
      msg = e instanceof Error ? e.message : String(e);
    }
    if (!ok) throw new StepError(step, cleanFormaMessage(msg));
  }
}

/** Forma messages look like "line 1: invariant violation on 'p_x': empty result: ... (auto-rolled back)". */
export function cleanFormaMessage(msg: string): string {
  if (/empty result/.test(msg)) return "nothing of the part would be left (the cut covers all of it).";
  if (/matched 0 edges/.test(msg)) return "no edges of that kind exist on this part.";
  if (/non-manifold|not watertight|WT=/.test(msg)) return "the result would not be a closed, printable solid.";
  return msg
    .replace(/^line \d+:\s*/i, "")
    .replace(/\s*\(auto-rolled back\)\s*$/i, "")
    .replace(/'p_[a-z0-9_]+'/g, "the part")
    .replace(/\| ?/g, "")
    .slice(0, 300);
}

function failure(e: unknown): JobFailure {
  if (e instanceof StepError) {
    return {
      ok: false,
      error: { code: "geometry_failed", message: e.message, stepLabel: e.step.label, partId: e.step.partId },
    };
  }
  const message = e instanceof Error ? e.message : String(e);
  const tooLarge = /too large/.test(message);
  return {
    ok: false,
    error: { code: tooLarge ? "geometry_too_large" : "geometry_failed", message, stepLabel: null, partId: null },
  };
}

function withSession<T>(engine: FormaEngine, fn: (s: FormaSession) => T): T {
  const session = engine.createSession();
  try {
    session.setUnit("mm");
    return fn(session);
  } finally {
    session.free();
  }
}

export function build(
  engine: FormaEngine,
  scene: Scene,
  fit: boolean,
  onProgress: (stage: "checking") => void = () => {},
): BuildOutput | JobFailure {
  const t0 = performance.now();
  try {
    return withSession(engine, (session) => {
      runSteps(session, compileParts(scene));
      const parts: PartStats[] = scene.parts.map((p) => {
        const inv = session.invariants(formaPartName(p.id));
        return {
          partId: p.id,
          volume: inv.volume,
          bbox: toBBox(inv.bbox_min, inv.bbox_max),
          watertight: inv.watertight,
          nonManifoldEdges: inv.non_manifold_edges,
          triangles: inv.tris,
        };
      });
      const glb = scene.parts.length > 0 ? session.exportSceneBytes("glb") : null;
      if (glb && glb.byteLength > MAX_OUTPUT_BYTES) throw new Error("model too large to preview");
      if (fit) onProgress("checking");
      const report = fit ? fitCheck(session, scene) : null;
      return { ok: true as const, glb, parts, fit: report, elapsedMs: Math.round(performance.now() - t0) };
    });
  } catch (e) {
    return failure(e);
  }
}

/**
 * Fit Lab. Runs on the built solids in `session` (parts already evaluated). Reference boxes are added here, so
 * results never depend on what any viewer has visible.
 */
export function fitCheck(session: FormaSession, scene: Scene): FitReport {
  const pairs: FitPair[] = [];
  if (scene.parts.length === 0 || scene.references.length === 0) {
    return { status: "clear", toleranceMm: FIT_TOLERANCE_MM, method: FIT_METHOD, pairs };
  }
  runSteps(session, compileReferences(scene));

  const queries: { part: (typeof scene.parts)[number]; ref: (typeof scene.references)[number] }[] = [];
  for (const part of scene.parts) for (const ref of scene.references) queries.push({ part, ref });

  // One batched eval of clearance() queries; they do not mutate the scene.
  const distances = new Map<string, number>();
  for (let i = 0; i < queries.length; i += 60) {
    const chunk = queries.slice(i, i + 60);
    const code = chunk.map((q) => `clearance(${formaPartName(q.part.id)}, ${formaRefName(q.ref.id)})`).join("\n");
    const obs = session.eval(code, { strict: true });
    for (const m of obs.text.matchAll(/^query: clearance\((\w+), (\w+)\): (CLEAR|INTERSECTING)[^\n]*?min_dist=([-0-9.eE+]+)/gm)) {
      distances.set(`${m[1]}|${m[2]}`, m[3] === "INTERSECTING" ? 0 : Number(m[4]));
    }
  }

  for (const { part, ref } of queries) {
    const pn = formaPartName(part.id);
    const rn = formaRefName(ref.id);
    const minDistance = distances.get(`${pn}|${rn}`);
    if (minDistance === undefined) throw new Error(`clearance query missing for ${part.name} / ${ref.name}`);
    let overlap: FitPair["overlap"] = null;
    if (minDistance <= FIT_TOLERANCE_MM) overlap = intersection(session, pn, rn, partBBox(part), referenceBBox(ref));
    const required = requiredClearanceOf(ref);
    const measured = Math.max(0, round4(minDistance));
    const status = classify(measured, overlap?.size ?? null, required);
    const base = {
      partId: part.id,
      partName: part.name,
      referenceId: ref.id,
      referenceName: ref.name,
      referenceKind: ref.kind,
      status,
      minDistance: measured,
      requiredClearance: required,
      requirementMet: required > 0 ? status === "clear" : null,
      overlap,
    };
    if (base.status !== "blocked") base.overlap = null;
    pairs.push({ ...base, message: pairMessage(base) });
  }
  return { status: roomStatus(pairs), toleranceMm: FIT_TOLERANCE_MM, method: FIT_METHOD, pairs };
}

function intersection(session: FormaSession, pn: string, rn: string, pb: BBox, rb: BBox): FitPair["overlap"] {
  const tmp = "x_fit_probe";
  try {
    session.eval(`${tmp} = ${pn} | intersect(${rn})`, { strict: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/empty result/.test(msg)) return null; // contact only: no shared volume
    // Unknown boolean failure: be conservative and report the envelope overlap as blocked.
    const min = { x: Math.max(pb.min.x, rb.min.x), y: Math.max(pb.min.y, rb.min.y), z: Math.max(pb.min.z, rb.min.z) };
    const max = { x: Math.min(pb.max.x, rb.max.x), y: Math.min(pb.max.y, rb.max.y), z: Math.min(pb.max.z, rb.max.z) };
    const size = { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z };
    if (size.x <= 0 || size.y <= 0 || size.z <= 0) return null;
    return { bbox: { min, max }, size, volume: round4(size.x * size.y * size.z), approximate: true };
  }
  const inv = session.invariants(tmp);
  session.eval(`del("${tmp}")`, { strict: true });
  const bbox = toBBox(inv.bbox_min, inv.bbox_max);
  return {
    bbox,
    size: { x: round4(inv.size[0]), y: round4(inv.size[1]), z: round4(inv.size[2]) },
    volume: round4(inv.volume),
  };
}

export function exportScene(
  engine: FormaEngine,
  scene: Scene,
  format: ExportFormat,
  bodyName: string,
): ExportOutput | JobFailure {
  const t0 = performance.now();
  if (scene.parts.length === 0) {
    return { ok: false, error: { code: "geometry_failed", message: "This revision has no parts to export.", stepLabel: null, partId: null } };
  }
  try {
    return withSession(engine, (session) => {
      runSteps(session, compileParts(scene));
      let bytes: Uint8Array;
      let merged = false;
      if (format === "glb") {
        bytes = session.exportSceneBytes("glb");
      } else {
        const union = unionStep(scene, bodyName);
        try {
          if (scene.parts.length === 1) {
            bytes = session.exportBytes(format, { part: formaPartName(scene.parts[0].id) });
          } else {
            runSteps(session, [union as BuildStep]);
            bytes = session.exportBytes(format, { part: bodyName });
            merged = true;
          }
        } catch {
          // Union failed strict checks: fall back to separate objects for every part.
          bytes = session.exportSceneBytes(format);
          merged = false;
        }
      }
      if (bytes.byteLength > MAX_OUTPUT_BYTES) throw new Error("export too large");
      return { ok: true as const, bytes, merged, elapsedMs: Math.round(performance.now() - t0) };
    });
  } catch (e) {
    return failure(e);
  }
}

function toBBox(min: number[], max: number[]): BBox {
  return {
    min: { x: round4(min[0]), y: round4(min[1]), z: round4(min[2]) },
    max: { x: round4(max[0]), y: round4(max[1]), z: round4(max[2]) },
  };
}

function round4(v: number) {
  return Math.round(v * 10000) / 10000;
}
