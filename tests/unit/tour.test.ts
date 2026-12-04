// Second example + guided-tour logic, through the same Forma build and Fit Lab code as live edits.
import { afterAll, describe, expect, it } from "vitest";
import { applyOperations } from "../../src/shared/apply.ts";
import { DEMO_PROMPTS, DEV_BOARD_EXAMPLE, USB_HUB_EXAMPLE } from "../../src/shared/example.ts";
import { emptyScene, type Scene } from "../../src/shared/scene.ts";
import { collisionCandidate, collisionPrompt, tourProgress } from "../../src/shared/tour.ts";
import { fixturePlan, mountPlan } from "../../src/server/ai/fixture.ts";
import { GeometryEngine } from "../../src/server/geometry/engine.ts";
import { aiRateLimiter } from "../../src/server/app.ts";
import { demoMountScene } from "../helpers.ts";

const geo = new GeometryEngine();
afterAll(() => geo.close());

async function fit(scene: Scene) {
  const out = await geo.build(scene);
  if (!out.ok) throw new Error(`${out.error.stepLabel}: ${out.error.message}`);
  return out.fit!;
}

function devBoardMount(): Scene {
  const refs = applyOperations(emptyScene(), DEV_BOARD_EXAMPLE).scene;
  return applyOperations(refs, mountPlan(refs).operations).scene;
}

describe("dev board cradle example", () => {
  it("builds a clear cradle with the open end on the −Y side, checked against both clearance volumes", async () => {
    const scene = devBoardMount();
    expect(scene.references.map((r) => r.name)).toEqual(["Dev board", "USB-C plug space", "Antenna keep-out"]);
    const report = await fit(scene);
    expect(report.status).toBe("clear");
    // 6 parts (base, back, left, right, front lip) x 3 volumes, every pair checked.
    expect(report.pairs).toHaveLength(scene.parts.length * 3);
    expect(scene.parts.map((p) => p.name)).toContain("Front wall");
  });

  it("the guided collision step blocks USB-C plug space, and the proposed cutout clears it", async () => {
    let scene = devBoardMount();
    const c = collisionCandidate(scene, await fit(scene))!;
    expect(c.partName).toBe("Front wall");
    expect(c.referenceName).toBe("USB-C plug space");
    expect(c.axis).toBe("y");
    expect(c.distance).toBe(4);
    expect(c.inward).toBe(true);
    scene = applyOperations(scene, [{ type: "move", target: c.partId, axis: c.axis, distance: c.distance }]).scene;
    const blocked = await fit(scene);
    expect(blocked.status).toBe("blocked");
    const hit = blocked.pairs.find((p) => p.status === "blocked")!;
    expect(hit.referenceName).toBe("USB-C plug space");
    expect(hit.overlap!.size.y).toBeCloseTo(3, 3);
    scene = applyOperations(scene, [{ type: "cut_from_reference", target: hit.partId, reference: hit.referenceId, margin: 0.5 }]).scene;
    expect((await fit(scene)).status).toBe("clear");
  });

  it("the offline planner understands the cradle prompt", () => {
    const refs = applyOperations(emptyScene(), DEV_BOARD_EXAMPLE).scene;
    const plan = fixturePlan({ requestId: "t", prompt: "Build a cradle around this board and leave the USB-C end open.", scene: refs, selectedPartId: null, fit: null });
    expect(plan.kind).toBe("proposal");
  });
});

describe("guided tour", () => {
  it("picks the USB hub lip and produces the exact demo prompt", async () => {
    const scene = demoMountScene();
    const c = collisionCandidate(scene, await fit(scene))!;
    expect(c.partName).toBe("Right wall");
    expect(c.distance).toBe(-4);
    expect(collisionPrompt(c)).toBe(DEMO_PROMPTS.moveWall);
  });

  it("derives progress from shared history and local flags", () => {
    const refs = applyOperations(emptyScene(), USB_HUB_EXAMPLE).scene;
    const h = (number: number, kind: "initial" | "example" | "edit" | "fit", fitStatus: "clear" | "blocked") => ({
      id: `rev_${number}`, number, parentId: null, kind, author: { id: "c_a", name: "A" }, summary: "", changes: [], fitStatus, createdAt: "",
    });
    const local = { fitChecked: false, exported: false };
    expect(tourProgress(emptyScene(), [h(1, "initial", "clear")], { fitStatus: "clear" }, local).filter((s) => s.done)).toHaveLength(0);
    const built = demoMountScene();
    const history = [h(4, "edit", "blocked"), h(3, "edit", "clear"), h(2, "example", "clear"), h(1, "initial", "clear")];
    const mid = tourProgress(built, history, { fitStatus: "blocked" }, local);
    expect(mid.map((s) => s.done)).toEqual([true, true, true, true, false, false]);
    const fixed = tourProgress(built, [h(5, "fit", "clear"), ...history], { fitStatus: "clear" }, { fitChecked: true, exported: true });
    expect(fixed.every((s) => s.done)).toBe(true);
    expect(tourProgress(refs, history.slice(2), { fitStatus: "clear" }, local)[1].done).toBe(false);
  });
});

describe("AI rate limiter", () => {
  it("limits per IP and globally per hour, then resets", () => {
    let t = 0;
    const limit = aiRateLimiter({ perIpPerHour: 2, globalPerHour: 3, now: () => t });
    expect(limit("a").ok).toBe(true);
    expect(limit("a").ok).toBe(true);
    expect(limit("a")).toMatchObject({ ok: false, scope: "ip" });
    expect(limit("b").ok).toBe(true);
    expect(limit("c")).toMatchObject({ ok: false, scope: "global" });
    t = 60 * 60 * 1000;
    expect(limit("a").ok).toBe(true);
  });
});