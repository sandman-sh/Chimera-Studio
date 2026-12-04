// Fit Lab on real Forma solids: the demo's blocked and clear revisions come from the same code as live edits.
import { afterAll, describe, expect, it } from "vitest";
import { FIT_TOLERANCE_MM } from "../../src/shared/fit.ts";
import { applyOperations } from "../../src/shared/apply.ts";
import { emptyScene, partBBox, referenceBBox } from "../../src/shared/scene.ts";
import { GeometryEngine } from "../../src/server/geometry/engine.ts";
import { apply, demoMountScene, partByName, refByName } from "../helpers.ts";

const geo = new GeometryEngine();
afterAll(() => geo.close());

async function fit(scene: Parameters<GeometryEngine["build"]>[0]) {
  const out = await geo.build(scene);
  if (!out.ok) throw new Error(out.error.message);
  return out.fit!;
}

describe("demo fixture", () => {
  it("the fresh mount is Clear; resting on the hub counts as Touching a reference object", async () => {
    const scene = demoMountScene();
    const report = await fit(scene);
    expect(report.status).toBe("clear");
    expect(report.toleranceMm).toBe(FIT_TOLERANCE_MM);
    const base = report.pairs.find((p) => p.partName === "Base plate" && p.referenceName === "USB hub")!;
    expect(base.status).toBe("touching");
    const lip = report.pairs.find((p) => p.partName === "Right wall" && p.referenceName === "Cable space")!;
    expect(lip.status).toBe("clear");
    expect(lip.minDistance).toBeCloseTo(1, 4);
  });

  it("moving the Right wall 4 mm inward blocks Cable space with Forma's exact overlap", async () => {
    const scene = demoMountScene();
    const wall = partByName(scene, "Right wall");
    const moved = applyOperations(scene, [{ type: "move", target: wall.id, axis: "x", distance: -4 }]);
    expect(moved.changes[0]).toBe("Right wall moved 4 mm inward (−X)");
    const report = await fit(moved.scene);
    expect(report.status).toBe("blocked");
    const hit = report.pairs.filter((p) => p.status === "blocked");
    expect(hit).toHaveLength(1);
    expect(hit[0].partName).toBe("Right wall");
    expect(hit[0].referenceName).toBe("Cable space");
    expect(hit[0].overlap!.size).toEqual({ x: 3, y: 24, z: 3 });
    expect(hit[0].overlap!.volume).toBeCloseTo(216, 3);
    expect(hit[0].overlap!.bbox).toEqual({ min: { x: 78, y: -12, z: 5 }, max: { x: 81, y: 12, z: 8 } });
    expect(hit[0].message).toBe("Right wall blocks Cable space: 3 × 24 × 3 mm overlap (216 mm³)");
  });

  it("the cutout clears the check although the wall's bounding box still overlaps the volume", async () => {
    let scene = demoMountScene();
    const wall = partByName(scene, "Right wall");
    const cable = refByName(scene, "Cable space");
    scene = apply(scene, [{ type: "move", target: wall.id, axis: "x", distance: -4 }]);
    scene = apply(scene, [{ type: "cut_from_reference", target: wall.id, reference: cable.id, margin: 0.5 }]);
    const pb = partBBox(partByName(scene, "Right wall"));
    const rb = referenceBBox(cable);
    // Envelope overlap on every axis: a bounding-box check would call this blocked.
    expect(Math.min(pb.max.x, rb.max.x) - Math.max(pb.min.x, rb.min.x)).toBeGreaterThan(0);
    expect(Math.min(pb.max.y, rb.max.y) - Math.max(pb.min.y, rb.min.y)).toBeGreaterThan(0);
    expect(Math.min(pb.max.z, rb.max.z) - Math.max(pb.min.z, rb.min.z)).toBeGreaterThan(0);
    const report = await fit(scene);
    expect(report.status).toBe("clear");
    const pair = report.pairs.find((p) => p.partName === "Right wall" && p.referenceName === "Cable space")!;
    expect(pair.status).toBe("clear");
    expect(pair.minDistance).toBeCloseTo(0.5, 3);
  });
});

describe("status definitions", () => {
  const base = () =>
    applyOperations(emptyScene(), [
      { type: "add_reference", key: "c", name: "Cable space", kind: "clearance", size: { width: 10, depth: 10, height: 10 }, position: { x: 0, y: 0, z: 5 } },
    ]).scene;

  it("flush contact with a clearance volume is Touching and raises room status to Touching", async () => {
    const scene = apply(base(), [
      { type: "add_box", key: "b", name: "Block", size: { width: 10, depth: 10, height: 10 }, position: { x: 10, y: 0, z: 5 } },
    ]);
    const report = await fit(scene);
    expect(report.pairs[0].status).toBe("touching");
    expect(report.status).toBe("touching");
  });

  it("overlap thinner than the tolerance is Touching, thicker is Blocked", async () => {
    const thin = await fit(apply(base(), [
      { type: "add_box", key: "b", name: "Block", size: { width: 10, depth: 10, height: 10 }, position: { x: 9.97, y: 0, z: 5 } },
    ]));
    expect(thin.pairs[0].status).toBe("touching");
    const thick = await fit(apply(base(), [
      { type: "add_box", key: "b", name: "Block", size: { width: 10, depth: 10, height: 10 }, position: { x: 9.9, y: 0, z: 5 } },
    ]));
    expect(thick.pairs[0].status).toBe("blocked");
    expect(thick.pairs[0].overlap!.size.x).toBeCloseTo(0.1, 3);
  });

  it("a gap just above the tolerance is Clear", async () => {
    const report = await fit(apply(base(), [
      { type: "add_box", key: "b", name: "Block", size: { width: 10, depth: 10, height: 10 }, position: { x: 10.06, y: 0, z: 5 } },
    ]));
    expect(report.pairs[0].status).toBe("clear");
  });

  it("a part fully containing a volume is Blocked (no surface contact needed)", async () => {
    const report = await fit(apply(base(), [
      { type: "add_box", key: "b", name: "Block", size: { width: 30, depth: 30, height: 30 }, position: { x: 0, y: 0, z: 5 } },
    ]));
    expect(report.pairs[0].status).toBe("blocked");
    expect(report.pairs[0].overlap!.volume).toBeCloseTo(1000, 2);
  });

  it("a round hole through a plate clears a cylinder-sized volume that its envelope overlaps", async () => {
    const scene = apply(
      applyOperations(emptyScene(), [
        { type: "add_reference", key: "pin", name: "Pin space", kind: "clearance", size: { width: 4, depth: 4, height: 20 }, position: { x: 0, y: 0, z: 0 } },
      ]).scene,
      [
        { type: "add_box", key: "p", name: "Plate", size: { width: 30, depth: 30, height: 4 }, position: { x: 0, y: 0, z: 0 } },
        { type: "cut_hole", target: "p", name: "Pin hole", radius: 3.2, axis: "z", center: { x: 0, y: 0, z: 0 }, depth: null },
      ],
    );
    const report = await fit(scene);
    expect(report.pairs[0].status).toBe("clear");
  });
});
