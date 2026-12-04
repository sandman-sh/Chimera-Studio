// Required clearance (too_close) and cutoutFor proximity, on real Forma. The shelf bracket path is in shelf.test.ts.
import { afterAll, describe, expect, it } from "vitest";
import { OperationError, applyOperations, cutoutFor } from "../../src/shared/apply.ts";
import { MAX_REQUIRED_CLEARANCE_MM, REPAIR_MARGIN_MM, classify, isFailing, meetsRequirement, repairMargin, roomStatus } from "../../src/shared/fit.ts";
import { OperationListSchema } from "../../src/shared/operations.ts";
import { type Scene, emptyScene } from "../../src/shared/scene.ts";
import { GeometryEngine } from "../../src/server/geometry/engine.ts";
import { apply, demoMountScene, partByName, refByName } from "../helpers.ts";

const geo = new GeometryEngine();
afterAll(() => geo.close());

async function fit(scene: Scene) {
  const out = await geo.build(scene);
  if (!out.ok) throw new Error(out.error.message);
  return out.fit!;
}

/** A 10 mm cube volume at the origin (x −5…5) and a 10 mm block whose near face is `gap` mm from the volume's +X face. */
function gapScene(gap: number, required?: number): Scene {
  const base = applyOperations(emptyScene(), [
    {
      type: "add_reference",
      key: "c",
      name: "Cable space",
      kind: "clearance",
      size: { width: 10, depth: 10, height: 10 },
      position: { x: 0, y: 0, z: 5 },
      ...(required === undefined ? {} : { requiredClearance: required }),
    },
  ]).scene;
  return apply(base, [{ type: "add_box", key: "b", name: "Block", size: { width: 10, depth: 10, height: 3 }, position: { x: 10 + gap, y: 0, z: 5 } }]);
}

describe("required clearance on built solids", () => {
  it("a gap below the requirement, with no intersection, is Too close", async () => {
    const report = await fit(gapScene(1, 2));
    const pair = report.pairs[0];
    expect(pair.status).toBe("too_close");
    expect(pair.overlap).toBeNull();
    expect(pair.minDistance).toBeCloseTo(1, 3);
    expect(pair.requiredClearance).toBe(2);
    expect(pair.requirementMet).toBe(false);
    expect(pair.message).toBe("Block is 1 mm from Cable space; 2 mm required");
    expect(report.status).toBe("too_close");
    expect(isFailing(pair)).toBe(true);
  });

  it("a gap exactly at the requirement is Clear and meets it", async () => {
    const pair = (await fit(gapScene(2, 2))).pairs[0];
    expect(pair.status).toBe("clear");
    expect(pair.requirementMet).toBe(true);
  });

  it("the epsilon accepts a shortfall of 0.001 mm and rejects 0.002 mm", () => {
    expect(meetsRequirement(1.999, 2)).toBe(true);
    expect(meetsRequirement(1.998, 2)).toBe(false);
    expect(classify(1.999, null, 2)).toBe("clear");
    expect(classify(1.998, null, 2)).toBe("too_close");
  });

  it("touching and blocked outrank too_close", async () => {
    expect((await fit(gapScene(0.04, 2))).pairs[0].status).toBe("touching");
    expect((await fit(gapScene(-1, 2))).pairs[0].status).toBe("blocked");
    expect(classify(0.5, { x: 1, y: 1, z: 1 }, 2)).toBe("blocked");
    expect(classify(0.04, null, 2)).toBe("touching");
  });

  it("room status priority is blocked > touching (clearance) > too_close > clear", () => {
    const pair = (status: string, referenceKind: "object" | "clearance") => ({ status, referenceKind }) as never;
    expect(roomStatus([pair("too_close", "clearance"), pair("touching", "clearance")])).toBe("touching");
    expect(roomStatus([pair("too_close", "clearance"), pair("blocked", "clearance")])).toBe("blocked");
    expect(roomStatus([pair("touching", "object"), pair("too_close", "clearance")])).toBe("too_close");
    expect(roomStatus([pair("touching", "object"), pair("clear", "clearance")])).toBe("clear");
  });

  it("scenes without the field, or with 0, behave exactly as before", async () => {
    for (const scene of [gapScene(1), gapScene(1, 0)]) {
      const pair = (await fit(scene)).pairs[0];
      expect(pair.status).toBe("clear");
      expect(pair.requiredClearance ?? 0).toBe(0);
      expect(pair.message).toBe("Block clears Cable space by 1 mm");
    }
    expect(refByName(gapScene(1, 0), "Cable space").requiredClearance).toBeUndefined();
  });

  it("the USB hub demo is unchanged: 3 × 24 × 3 mm, 216 mm³ blocked overlap, and the cutout clears", async () => {
    const scene = demoMountScene();
    expect((await fit(scene)).status).toBe("clear");
    const wall = partByName(scene, "Right wall");
    const moved = apply(scene, [{ type: "move", target: wall.id, axis: "x", distance: -4 }]);
    const report = await fit(moved);
    const hit = report.pairs.find((p) => p.status === "blocked")!;
    expect(hit.overlap!.size).toEqual({ x: 3, y: 24, z: 3 });
    expect(hit.overlap!.volume).toBeCloseTo(216, 3);
    expect(hit.overlap!.approximate).toBeUndefined();
    const cable = refByName(moved, "Cable space");
    const fixed = await fit(apply(moved, [{ type: "cut_from_reference", target: wall.id, reference: cable.id, margin: repairMargin(cable) }]));
    expect(fixed.status).toBe("clear");
    expect(repairMargin(cable)).toBe(REPAIR_MARGIN_MM);
  });
});

describe("requiredClearance operations", () => {
  const edit = (target: string, o: Record<string, unknown>) => ({ type: "edit_reference", target, size: null, position: null, kind: null, ...o }) as never;
  const ref = (extra: Record<string, unknown>) => ({
    type: "add_reference",
    key: "v",
    name: "Vol",
    kind: "clearance",
    size: { width: 10, depth: 10, height: 10 },
    position: { x: 0, y: 0, z: 5 },
    ...extra,
  });

  it("the schema accepts 0, 50, null and absent; rejects negative, > 50, NaN and Infinity", () => {
    for (const ok of [0, 1.5, MAX_REQUIRED_CLEARANCE_MM, null, undefined]) {
      expect(OperationListSchema.safeParse([ref({ requiredClearance: ok })]).success, String(ok)).toBe(true);
      expect(OperationListSchema.safeParse([edit("x", { requiredClearance: ok })]).success, `edit ${String(ok)}`).toBe(true);
    }
    for (const bad of [-1, 50.01, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "2"]) {
      expect(OperationListSchema.safeParse([ref({ requiredClearance: bad })]).success, String(bad)).toBe(false);
      expect(OperationListSchema.safeParse([edit("x", { requiredClearance: bad })]).success, `edit ${String(bad)}`).toBe(false);
    }
  });

  it("the cut margin allows up to 60 mm and no more", () => {
    const cut = (margin: number) => [{ type: "cut_from_reference", target: "a", reference: "b", margin }];
    expect(OperationListSchema.safeParse(cut(60)).success).toBe(true);
    expect(OperationListSchema.safeParse(cut(60.5)).success).toBe(false);
  });

  it("a requirement on a reference object is rejected, on add and on edit", () => {
    expect(() => applyOperations(emptyScene(), [ref({ kind: "object", requiredClearance: 2 }) as never])).toThrow(OperationError);
    expect(() => applyOperations(emptyScene(), [ref({ kind: "object", requiredClearance: 2 }) as never])).toThrow(/clearance volumes/);
    const scene = applyOperations(emptyScene(), [ref({ kind: "object" }) as never]).scene;
    const id = scene.references[0].id;
    expect(() => applyOperations(scene, [edit(id, { requiredClearance: 2 })])).toThrow(/reference object/);
    expect(() => applyOperations(scene, [edit(id, { kind: "object", requiredClearance: 2 })])).toThrow(/reference object/);
  });

  it("add stores the requirement; edit sets, changes and clears it", () => {
    let scene = applyOperations(emptyScene(), [ref({ requiredClearance: 1.25 }) as never]).scene;
    const id = scene.references[0].id;
    expect(scene.references[0].requiredClearance).toBe(1.25);
    scene = applyOperations(scene, [edit(id, { requiredClearance: 3 })]).scene;
    expect(scene.references[0].requiredClearance).toBe(3);
    const cleared = applyOperations(scene, [edit(id, { requiredClearance: 0 })]);
    expect(cleared.scene.references[0].requiredClearance).toBeUndefined();
    expect(cleared.changes[0]).toBe("Vol: required clearance 3 → 0 mm");
  });

  it("switching a volume to object removes its requirement and says so", () => {
    const scene = applyOperations(emptyScene(), [ref({ requiredClearance: 2 }) as never]).scene;
    const out = applyOperations(scene, [edit(scene.references[0].id, { kind: "object" })]);
    expect(out.scene.references[0].kind).toBe("object");
    expect(out.scene.references[0].requiredClearance).toBeUndefined();
    expect(out.changes[0]).toContain("required clearance removed");
  });

  it("the input scene is not mutated", () => {
    const scene = applyOperations(emptyScene(), [ref({ requiredClearance: 2 }) as never]).scene;
    const snapshot = JSON.stringify(scene);
    applyOperations(scene, [edit(scene.references[0].id, { kind: "object" })]);
    expect(JSON.stringify(scene)).toBe(snapshot);
  });
});

describe("cutoutFor proximity", () => {
  const parts = (gap: number) => {
    const scene = gapScene(gap, 2);
    return { scene, part: partByName(scene, "Block"), vol: refByName(scene, "Cable space") };
  };

  it("cuts a part that is within the margin without overlapping", () => {
    const { part, vol } = parts(1);
    const cut = cutoutFor(part, vol, 2.5);
    expect(cut).not.toBeNull();
    // The cut reaches margin (2.5) beyond the volume's +X face at x = 5.
    expect(cut!.center.x + cut!.size.x / 2).toBeCloseTo(7.5, 6);
  });

  it("a part farther than the margin gives null, and the operation fails with the distance message", () => {
    const { scene, part, vol } = parts(3);
    expect(cutoutFor(part, vol, 2.5)).toBeNull();
    expect(() => applyOperations(scene, [{ type: "cut_from_reference", target: part.id, reference: vol.id, margin: 2.5 }])).toThrow(
      "Block is more than 2.5 mm from Cable space, so there is nothing to cut.",
    );
  });

  it("the cutout from a too-close part builds Clear and meets the requirement", async () => {
    const { scene, part, vol } = parts(1);
    const fixed = apply(scene, [{ type: "cut_from_reference", target: part.id, reference: vol.id, margin: repairMargin(vol) }]);
    const pair = (await fit(fixed)).pairs[0];
    expect(pair.status).toBe("clear");
    expect(pair.minDistance).toBeGreaterThanOrEqual(2);
    expect(pair.requirementMet).toBe(true);
  });
});
