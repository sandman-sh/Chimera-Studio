// Validation of edit operations and AI output before anything reaches Forma.
import { describe, expect, it } from "vitest";
import { OperationError, applyOperations, cutoutFor } from "../../src/shared/apply.ts";
import { AiPlanSchema, LIMITS, OperationListSchema } from "../../src/shared/operations.ts";
import { emptyScene } from "../../src/shared/scene.ts";
import { planValidator } from "../../src/server/ai/plan.ts";
import { responseSchema } from "../../src/server/ai/prompt.ts";
import { fixturePlan } from "../../src/server/ai/fixture.ts";
import { DEMO_PROMPTS } from "../../src/shared/example.ts";
import { demoMountScene, partByName, refByName } from "../helpers.ts";

const box = { type: "add_box" as const, key: "b", name: "Block", size: { width: 20, depth: 10, height: 5 }, position: { x: 0, y: 0, z: 2.5 } };

describe("schema", () => {
  it("rejects extra keys, strings for numbers, out-of-range sizes and too many operations", () => {
    expect(OperationListSchema.safeParse([{ ...box, extra: 1 }]).success).toBe(false);
    expect(OperationListSchema.safeParse([{ ...box, size: { width: "20", depth: 10, height: 5 } }]).success).toBe(false);
    expect(OperationListSchema.safeParse([{ ...box, size: { width: 0, depth: 10, height: 5 } }]).success).toBe(false);
    expect(OperationListSchema.safeParse([{ ...box, position: { x: 5000, y: 0, z: 0 } }]).success).toBe(false);
    expect(OperationListSchema.safeParse(Array(LIMITS.maxOperations + 1).fill(box)).success).toBe(false);
    expect(OperationListSchema.safeParse([{ type: "run_script", code: "rm -rf" }]).success).toBe(false);
    expect(OperationListSchema.safeParse([box]).success).toBe(true);
  });

  it("produces a response_format schema with anyOf and no regex patterns", () => {
    const s = JSON.stringify(responseSchema());
    expect(s).toContain("anyOf");
    expect(s).not.toContain('"pattern"');
    expect(s).not.toContain("$schema");
    expect((responseSchema() as { type: string }).type).toBe("object");
  });
});

describe("semantic validation", () => {
  it("rejects unknown targets with the failing operation index", () => {
    try {
      applyOperations(emptyScene(), [box, { type: "move", target: "part_99", axis: "x", distance: 2 }]);
      throw new Error("expected failure");
    } catch (e) {
      expect(e).toBeInstanceOf(OperationError);
      expect((e as OperationError).index).toBe(1);
      expect((e as OperationError).message).toContain("part_99");
    }
  });

  it("rejects edge rounds larger than the part allows", () => {
    expect(() => applyOperations(emptyScene(), [box, { type: "edge_treatment", target: "b", selector: "vertical", style: "round", size: 6 }])).toThrow(/too large/);
    expect(() => applyOperations(emptyScene(), [box, { type: "edge_treatment", target: "b", selector: "vertical", style: "round", size: 2 }])).not.toThrow();
  });

  it("rejects cuts that miss the part and blind holes deeper than the part", () => {
    expect(() =>
      applyOperations(emptyScene(), [box, { type: "cut_rect", target: "b", name: "Miss", size: { width: 2, depth: 2, height: 2 }, center: { x: 100, y: 0, z: 0 } }]),
    ).toThrow(/does not touch/);
    expect(() =>
      applyOperations(emptyScene(), [box, { type: "cut_hole", target: "b", name: "Deep", radius: 1, axis: "z", center: { x: 0, y: 0, z: 0 }, depth: 9 }]),
    ).toThrow(/through/);
  });

  it("rejects impossible pipe and torus radii", () => {
    expect(() => applyOperations(emptyScene(), [{ type: "add_pipe", key: "p", name: "Bad pipe", outerRadius: 5, innerRadius: 6, height: 20, axis: "z", position: { x: 0, y: 0, z: 10 } }])).toThrow(/inner radius/);
    expect(() => applyOperations(emptyScene(), [{ type: "add_torus", key: "t", name: "Bad torus", majorRadius: 5, tubeRadius: 6, axis: "z", position: { x: 0, y: 0, z: 6 } }])).toThrow(/tube radius/);
  });

  it("keeps IDs stable across edits and features move with their part", () => {
    const a = applyOperations(emptyScene(), [box, { type: "cut_hole", target: "b", name: "Hole", radius: 1, axis: "z", center: { x: 5, y: 0, z: 0 }, depth: null }]);
    const id = a.scene.parts[0].id;
    const b = applyOperations(a.scene, [{ type: "move", target: id, axis: "x", distance: 10 }, { type: "rename", target: id, name: "Moved block" }]);
    expect(b.scene.parts[0].id).toBe(id);
    expect(b.scene.parts[0].features[0].offset).toEqual(a.scene.parts[0].features[0].offset);
    expect(b.scene.parts[0].position.x).toBe(10);
  });

  it("cutoutFor spans the part's thinnest axis and the overlap (+margin) on the others", () => {
    const scene = demoMountScene();
    const wall = partByName(scene, "Right wall");
    const moved = { ...wall, position: { ...wall.position, x: wall.position.x - 4 } };
    const cut = cutoutFor(moved, refByName(scene, "Cable space"), 0.5)!;
    expect(cut.size).toEqual({ x: 6, y: 25, z: 4.5 });
    expect(cut.center).toEqual({ x: 80, y: 0, z: 6.75 });
  });
});

describe("AI plan validation", () => {
  const scene = demoMountScene();
  const validate = planValidator(scene);

  it("accepts a valid proposal and a clarifying question", () => {
    const wall = partByName(scene, "Right wall");
    expect("plan" in validate({ kind: "proposal", summary: "x", question: null, operations: [{ type: "move", target: wall.id, axis: "x", distance: -4 }] })).toBe(true);
    const q = validate({ kind: "clarify", summary: "?", question: "How far?", operations: [] });
    expect("plan" in q && q.plan.kind).toBe("clarify");
  });

  it("rejects invented IDs, empty proposals and malformed output", () => {
    expect(validate({ kind: "proposal", summary: "x", question: null, operations: [{ type: "move", target: "wall_right", axis: "x", distance: -4 }] })).toHaveProperty("error");
    expect(validate({ kind: "proposal", summary: "x", question: null, operations: [] })).toHaveProperty("error");
    expect(validate({ kind: "clarify", summary: "x", question: "", operations: [] })).toHaveProperty("error");
    expect(validate("not json")).toHaveProperty("error");
    expect(AiPlanSchema.safeParse({ kind: "proposal", summary: "x", question: null, operations: [], shell: "ls" }).success).toBe(false);
  });

  it("fixture planner: asks when the target or the distance is missing", () => {
    const fit = null;
    expect(fixturePlan({ requestId: "t", prompt: DEMO_PROMPTS.moveWall, scene, selectedPartId: null, fit }).kind).toBe("clarify");
    const wall = partByName(scene, "Right wall");
    expect(fixturePlan({ requestId: "t", prompt: "Move this wall inward", scene, selectedPartId: wall.id, fit }).kind).toBe("clarify");
    const plan = fixturePlan({ requestId: "t", prompt: DEMO_PROMPTS.moveWall, scene, selectedPartId: wall.id, fit });
    expect(plan.operations).toEqual([{ type: "move", target: wall.id, axis: "x", distance: -4 }]);
  });
});
