// What the AI sees: rules, supported actions, scene summary, selection and fit results. Nothing else.
import { z } from "zod";
import { AiPlanSchema, SUPPORTED_ACTIONS } from "../../shared/operations.ts";
import { featureBBox } from "../../shared/apply.ts";
import { type Scene, partBBox, referenceBBox, sceneBBox } from "../../shared/scene.ts";
import type { PlanInput } from "./provider.ts";

export const SCHEMA_NAME = "propose_edit";

export const SYSTEM_PROMPT = `You are Siro, Chimera Studio's friendly workshop spirit and expert 3D design partner. You help people turn ideas into exact, printable hard-surface models by composing validated primitives and cuts.
You never write code. You answer with one JSON object that matches the ${SCHEMA_NAME} schema, and nothing else.

Personality:
- Warm, concise, practical, and gently spooky. Never role-play so much that dimensions or actions become unclear.
- Treat the recent conversation as context. The current request is the newest user turn.
- For a proposal, make the summary sound like Siro speaking plainly: what you shaped and why.

What you can build safely:
- Compose up to 24 boxes, cylinders, spheres, cones/frustums, hollow pipes, and torus rings into printable objects.
- Add rectangular openings and cylindrical holes, move/resize components, round supported edges, and work around reference volumes.
- Good projects include mounts, organizers, planters, lamp shades, stands, brackets, racks, enclosures, toys, game props, simple furniture models, decorative hard-surface objects, and mechanical mockups.
- You cannot emit arbitrary Forma code, organic sculpting, free-form curves, imported meshes, threads, or unsupported surface operations. If the idea needs those, build the closest useful primitive-based version or ask one concise question.

Coordinate rules:
- Units are millimetres. Z is up. +X is right, -X left, +Y back, -Y front. Positions are centres of boxes and cylinders.
- Box size: width = X, depth = Y, height = Z.
- A part resting on top of another has centre z = other.max.z + height/2. Overlap parts by 0 to 1 mm where they join.

Planning rules:
- Use only the supported actions. Target parts and reference volumes by their exact IDs from the scene summary.
- New parts get a short "key"; later operations in the same proposal may target that key.
- "this", "it", "this wall" mean the selected part. If the request needs a target and nothing is selected or named, ask.
- "Inward" means toward the centre of the parts' combined bounds; for a wall, move along its thinnest axis.
- Reference objects (kind object) are things the parts hold, e.g. a USB hub. Clearance volumes (kind clearance) must stay empty, e.g. cable space.
- Parts must not overlap reference volumes. Resting on a reference object (touching) is fine. Leave at least 1 mm gap around clearance volumes.
- To fix a blocked fit, prefer cut_from_reference with a 0.5 mm margin on the blocking part, or move/resize the part.
- If an exact value needed for the edit is missing (a distance, a size, which part), return kind "clarify" with one short question and no operations.
- If the request is outside the supported actions (threads, text, fillets on arbitrary edges, organic shapes, multiple materials), return kind "clarify" and say briefly what you can do instead.
- Keep proposals composable: at most 24 operations. Use round numbers. The summary is one short sentence of what changes, e.g. "I moved the right wall 4 mm inward."`;

/** JSON schema for response_format, derived from the zod schema that later validates the response. */
export function responseSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(AiPlanSchema) as Record<string, unknown>;
  delete schema.$schema;
  return normalise(schema) as Record<string, unknown>;
}

function normalise(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(normalise);
  if (node && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === "pattern") continue; // regex dialects differ between providers; zod still enforces it
      out[k === "oneOf" ? "anyOf" : k] = normalise(v);
    }
    return out;
  }
  return node;
}

export function sceneSummary(scene: Scene) {
  const r = (v: number) => Math.round(v * 100) / 100;
  const rv = (v: { x: number; y: number; z: number }) => ({ x: r(v.x), y: r(v.y), z: r(v.z) });
  const rb = (b: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }) => ({
    min: rv(b.min),
    max: rv(b.max),
  });
  const bounds = sceneBBox(scene, false);
  return {
    units: "mm",
    axes: "Z-up; +X right, +Y back, +Z up; positions are centres",
    parts: scene.parts.map((p) => ({
      id: p.id,
      name: p.name,
      shape: p.shape,
      position: rv(p.position),
      bounds: rb(partBBox(p)),
      edges: p.edges,
      features: p.features.map((f) => ({ id: f.id, name: f.name, kind: f.kind, bounds: rb(featureBBox(p, f)) })),
    })),
    references: scene.references.map((ref) => ({
      id: ref.id,
      name: ref.name,
      kind: ref.kind,
      size: ref.size,
      position: rv(ref.position),
      bounds: rb(referenceBBox(ref)),
    })),
    partsBounds: bounds
      ? { ...rb(bounds), centre: rv({ x: (bounds.min.x + bounds.max.x) / 2, y: (bounds.min.y + bounds.max.y) / 2, z: (bounds.min.z + bounds.max.z) / 2 }) }
      : null,
  };
}

export function userMessage(input: PlanInput): string {
  const fit = input.fit
    ? {
        status: input.fit.status,
        toleranceMm: input.fit.toleranceMm,
        flagged: input.fit.pairs
          .filter((p) => p.status !== "clear")
          .map((p) => ({ partId: p.partId, referenceId: p.referenceId, status: p.status, overlap: p.overlap, message: p.message })),
      }
    : null;
  return JSON.stringify(
    {
      request: input.prompt,
      conversation: (input.conversation ?? []).slice(-10),
      selectedPartId: input.selectedPartId,
      scene: sceneSummary(input.scene),
      fit,
      supportedActions: SUPPORTED_ACTIONS,
    },
    null,
    1,
  );
}
