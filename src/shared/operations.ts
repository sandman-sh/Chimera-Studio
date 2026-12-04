// The supported modeling actions. One zod definition drives validation and the AI tool schema.
// AI output is untrusted: every field is bounded here and checked again semantically in apply.ts.
import { z } from "zod";

export const LIMITS = {
  maxOperations: 24,
  maxParts: 40,
  maxReferences: 12,
  maxFeaturesPerPart: 16,
  maxCoord: 1000,
  minDim: 0.2,
  maxDim: 1000,
  maxMove: 1000,
  maxEdge: 50,
  maxNameLength: 40,
  maxPromptLength: 1200,
} as const;

const Coord = z.number().min(-LIMITS.maxCoord).max(LIMITS.maxCoord);
const Dim = z.number().min(LIMITS.minDim).max(LIMITS.maxDim);
const Vec = z.object({ x: Coord, y: Coord, z: Coord }).strict();
const Size = z.object({ width: Dim, depth: Dim, height: Dim }).strict();
const AxisE = z.enum(["x", "y", "z"]);
const Name = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.maxNameLength)
  .regex(/^[\p{L}\p{N} _\-().#/+]+$/u, "names may use letters, numbers, spaces and - _ ( ) . # / +");
const Key = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/, "lower-case identifier");
const Target = z.string().min(1).max(60);
const Clearance = z
  .number()
  .min(0)
  .max(50)
  .describe("Clearance volumes only: minimum gap in mm every part must keep from this volume (0 = only forbid overlap and contact)");

export const OperationSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("add_box"),
      key: Key.describe("Short identifier so later operations in this proposal can target the new part"),
      name: Name,
      size: Size,
      position: Vec.describe("Centre of the box in mm"),
    })
    .strict(),
  z
    .object({
      type: z.literal("add_cylinder"),
      key: Key,
      name: Name,
      radius: Dim,
      height: Dim,
      axis: AxisE,
      position: Vec.describe("Centre of the cylinder in mm"),
    })
    .strict(),
  z.object({ type: z.literal("add_sphere"), key: Key, name: Name, radius: Dim, position: Vec }).strict(),
  z
    .object({
      type: z.literal("add_cone"),
      key: Key,
      name: Name,
      bottomRadius: Dim,
      topRadius: z.number().min(0).max(LIMITS.maxDim),
      height: Dim,
      axis: AxisE,
      position: Vec,
    })
    .strict(),
  z
    .object({
      type: z.literal("add_pipe"),
      key: Key,
      name: Name,
      outerRadius: Dim,
      innerRadius: Dim,
      height: Dim,
      axis: AxisE,
      position: Vec,
    })
    .strict(),
  z
    .object({
      type: z.literal("add_torus"),
      key: Key,
      name: Name,
      majorRadius: Dim,
      tubeRadius: Dim,
      axis: AxisE,
      position: Vec,
    })
    .strict(),
  z
    .object({
      type: z.literal("move"),
      target: Target.describe("Part or reference ID"),
      axis: AxisE,
      distance: z.number().min(-LIMITS.maxMove).max(LIMITS.maxMove).describe("Signed distance in mm"),
    })
    .strict(),
  z
    .object({
      type: z.literal("set_position"),
      target: Target,
      position: Vec,
    })
    .strict(),
  z
    .object({
      type: z.literal("resize"),
      target: Target.describe("Part ID"),
      dimension: z.enum(["width", "depth", "height", "radius", "bottomRadius", "topRadius", "outerRadius", "innerRadius", "majorRadius", "tubeRadius"]),
      value: Dim,
      anchor: z
        .enum(["center", "min", "max"])
        .describe("Which face stays fixed: min keeps the -axis face, max keeps the +axis face"),
    })
    .strict(),
  z
    .object({
      type: z.literal("edge_treatment"),
      target: Target,
      selector: z.enum(["vertical", "top", "bottom"]),
      style: z.enum(["round", "chamfer", "none"]),
      size: z.number().min(0).max(LIMITS.maxEdge),
    })
    .strict(),
  z
    .object({
      type: z.literal("cut_rect"),
      target: Target,
      name: Name,
      size: Size,
      center: Vec.describe("Absolute centre of the rectangular opening in mm"),
    })
    .strict(),
  z
    .object({
      type: z.literal("cut_hole"),
      target: Target,
      name: Name,
      radius: Dim,
      axis: AxisE,
      center: Vec.describe("Absolute centre; the coordinate along the hole axis is ignored for through holes"),
      depth: Dim.nullable().describe("null = through the whole part; otherwise blind depth from the +axis face"),
    })
    .strict(),
  z
    .object({
      type: z.literal("cut_from_reference"),
      target: Target.describe("Part ID"),
      reference: Target.describe("Reference volume ID the part must clear"),
      margin: z.number().min(0).max(60).describe("Distance in mm the cut leaves around the reference: its requiredClearance plus 0.5 mm"),
    })
    .strict(),
  z
    .object({
      type: z.literal("remove_feature"),
      target: Target,
      feature: Target,
    })
    .strict(),
  z.object({ type: z.literal("remove_part"), target: Target }).strict(),
  z.object({ type: z.literal("rename"), target: Target, name: Name }).strict(),
  z
    .object({
      type: z.literal("add_reference"),
      key: Key,
      name: Name,
      kind: z.enum(["object", "clearance"]),
      size: Size,
      position: Vec,
      requiredClearance: Clearance.nullable().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("edit_reference"),
      target: Target,
      size: Size.nullable(),
      position: Vec.nullable(),
      kind: z.enum(["object", "clearance"]).nullable(),
      requiredClearance: Clearance.nullable().optional(),
    })
    .strict(),
  z.object({ type: z.literal("remove_reference"), target: Target }).strict(),
]);

export type Operation = z.infer<typeof OperationSchema>;
export type OperationType = Operation["type"];

export const OperationListSchema = z.array(OperationSchema).min(1).max(LIMITS.maxOperations);

/** What the AI must return: either a proposal or one short clarifying question. */
export const AiPlanSchema = z
  .object({
    kind: z.enum(["proposal", "clarify"]),
    summary: z.string().max(160).describe("One short sentence describing the change, e.g. 'Right wall moved 4 mm inward'"),
    question: z.string().max(240).nullable().describe("Required when kind is clarify; otherwise null"),
    operations: z.array(OperationSchema).max(LIMITS.maxOperations),
  })
  .strict();
export type AiPlan = z.infer<typeof AiPlanSchema>;

export const SUPPORTED_ACTIONS: Record<OperationType, string> = {
  add_box: "Add a box part with a name, exact size (width X, depth Y, height Z) and centre position.",
  add_cylinder: "Add a solid cylinder with radius, height, axis (x|y|z) and centre position.",
  add_sphere: "Add a sphere with an exact radius and centre position.",
  add_cone: "Add a cone or frustum with bottom radius, top radius (0 for a point), height, axis and centre position.",
  add_pipe: "Add a hollow round pipe with outer radius, inner radius, height, axis and centre position.",
  add_torus: "Add a torus/ring with major radius, tube radius, axis and centre position.",
  move: "Move a part or reference volume along one axis by a signed distance.",
  set_position: "Set the centre position of a part or reference volume.",
  resize: "Change one exact dimension of any supported primitive (box size, radius/height, cone radii, pipe radii, or torus radii).",
  edge_treatment:
    "Round or chamfer edges of a part. Boxes: vertical, top or bottom edges. Z-axis cylinders: top or bottom rim. style none removes it.",
  cut_rect: "Cut a rectangular opening or pocket into a part (absolute centre and size).",
  cut_hole: "Cut a cylindrical hole into a part along an axis (through, or blind with a depth).",
  cut_from_reference:
    "Cut an opening in a part wherever it comes within `margin` mm of a reference volume. Use margin = the volume's requiredClearance + 0.5 to fix a blocked or too-close fit.",
  remove_feature: "Remove a cut or hole feature from a part by feature ID.",
  remove_part: "Remove a part.",
  rename: "Rename a part or reference volume.",
  add_reference: "Add a reference object (kind object) or clearance volume (kind clearance) as a box, optionally with a requiredClearance in mm.",
  edit_reference: "Change the size, position, kind or requiredClearance (mm, clearance volumes only) of a reference volume.",
  remove_reference: "Remove a reference volume.",
};

export function formatZodError(err: z.ZodError): string {
  return err.issues
    .slice(0, 4)
    .map((i) => `${i.path.length ? i.path.join(".") : "value"}: ${i.message}`)
    .join("; ");
}
