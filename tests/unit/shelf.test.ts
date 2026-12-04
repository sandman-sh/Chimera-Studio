// Shelf bracket example through the fixture planner and the real build, then its exports.
import { afterEach, describe, expect, it } from "vitest";
import { applyOperations } from "../../src/shared/apply.ts";
import { EXAMPLES, SHELF_BRACKET_EXAMPLE } from "../../src/shared/example.ts";
import type { FitPair } from "../../src/shared/fit.ts";
import { emptyScene, partBBox } from "../../src/shared/scene.ts";
import { MINA, makeService, partByName, refByName, stlBounds, tempDir, threeMfInfo } from "../helpers.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function shelfRoom() {
  const tmp = tempDir();
  const ctx = makeService(tmp.dir);
  cleanups.push(tmp.cleanup, () => ctx.close());
  const { service, geo } = ctx;
  const room = service.createRoom("Shelf bracket", MINA);
  const roomId = room.room.id;
  const ex = await service.loadExample(roomId, { author: MINA, baseRevisionId: room.current.id, example: "shelf-bracket" });
  const propose = async (base: string, prompt: string, selectedPartId: string | null) => {
    const res = await service.proposeFromPrompt(roomId, { author: MINA, prompt, baseRevisionId: base, selectedPartId, socketId: null });
    if (res.kind !== "proposal") throw new Error(`expected a proposal for "${prompt}", got ${res.kind}`);
    return res.proposal;
  };
  const pairs = async (scene: Parameters<typeof geo.build>[0]): Promise<FitPair[]> => {
    const out = await geo.build(scene);
    if (!out.ok) throw new Error(out.error.message);
    return out.fit!.pairs;
  };
  const built = service.applyProposal((await propose(ex.id, EXAMPLES["shelf-bracket"].buildPrompt, null)).id, MINA);
  return { service, roomId, propose, pairs, built };
}
const find = (pairs: FitPair[], part: string, ref = "Screwdriver path") => pairs.find((p) => p.partName === part && p.referenceName === ref)!;

describe("shelf bracket example", () => {
  it("loads the documented geometry", () => {
    const scene = applyOperations(emptyScene(), SHELF_BRACKET_EXAMPLE).scene;
    expect(refByName(scene, "Shelf board")).toMatchObject({ kind: "object", size: { width: 120, depth: 150, height: 18 }, position: { x: 0, y: -75, z: 109 } });
    expect(refByName(scene, "Screwdriver path")).toMatchObject({
      kind: "clearance",
      size: { width: 6, depth: 79, height: 6 },
      position: { x: 0, y: -40.5, z: 40 },
      requiredClearance: 1,
    });
  });

  it("build clear → extend rib 15 blocked → cutout clear (≈1.5 mm)", async () => {
    const { service, propose, pairs, built } = await shelfRoom();
    expect(built.fitStatus).toBe("clear");
    expect(built.scene.parts.map((p) => p.name)).toEqual(["Wall plate", "Shelf arm", "Support rib"]);
    const p0 = await pairs(built.scene);
    expect(find(p0, "Wall plate").status).toBe("clear");
    expect(find(p0, "Wall plate").minDistance).toBeCloseTo(1.7489, 3);
    expect(find(p0, "Support rib").minDistance).toBeCloseTo(12, 3);
    const rib = partByName(built.scene, "Support rib");

    const ext = service.applyProposal((await propose(built.id, "Extend this part down by 15 mm.", rib.id)).id, MINA);
    expect(ext.fitStatus).toBe("blocked");
    expect(find(await pairs(ext.scene), "Support rib").status).toBe("blocked");

    const fix = await propose(ext.id, "Cut an opening so this part clears the screwdriver path.", rib.id);
    expect(fix.operations[0]).toMatchObject({ type: "cut_from_reference", margin: 1.5 });
    expect(fix.summary).toContain("1.5 mm");
    const repaired = service.applyProposal(fix.id, MINA);
    expect(repaired.fitStatus).toBe("clear");
    const pair = find(await pairs(repaired.scene), "Support rib");
    expect(pair.status).toBe("clear");
    expect(pair.minDistance).toBeCloseTo(1.5, 2);
    expect(pair.requirementMet).toBe(true);
  });

  it("extend 11.5 → too close (≈0.5 mm), cutout → clear (≈1.5 mm)", async () => {
    const { service, propose, pairs, built } = await shelfRoom();
    const rib = partByName(built.scene, "Support rib");
    const ext = service.applyProposal((await propose(built.id, "Extend this part down by 11.5 mm.", rib.id)).id, MINA);
    expect(ext.fitStatus).toBe("too_close");
    const tight = find(await pairs(ext.scene), "Support rib");
    expect(tight.status).toBe("too_close");
    expect(tight.minDistance).toBeCloseTo(0.5, 2);
    expect(tight.message).toContain("1 mm required");

    const fix = await propose(ext.id, "Fix this", rib.id);
    expect(fix.operations[0]).toMatchObject({ type: "cut_from_reference", margin: 1.5 });
    const repaired = service.applyProposal(fix.id, MINA);
    expect(repaired.fitStatus).toBe("clear");
    expect(find(await pairs(repaired.scene), "Support rib").minDistance).toBeCloseTo(1.5, 2);
  });

  it("STL and 3MF exports of the repaired revision: millimetres, Z-up, parts only", async () => {
    const { service, roomId, propose, built } = await shelfRoom();
    const rib = partByName(built.scene, "Support rib");
    const ext = service.applyProposal((await propose(built.id, "Extend this part down by 15 mm.", rib.id)).id, MINA);
    const repaired = service.applyProposal((await propose(ext.id, "Cut an opening", rib.id)).id, MINA);
    expect(repaired.fitStatus).toBe("clear");

    // Expected bounds from the scene's parts alone: the shelf board (z up to 118) and the driver path must not appear.
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const p of repaired.scene.parts) {
      const bb = partBBox(p);
      (['x', 'y', 'z'] as const).forEach((a, i) => {
        lo[i] = Math.min(lo[i], bb.min[a]);
        hi[i] = Math.max(hi[i], bb.max[a]);
      });
    }
    const round = (v: number[]) => v.map((x) => Math.round(x * 1000) / 1000);

    const stl = await service.exportRevision(roomId, repaired.id, "stl");
    const sb = stlBounds(stl.bytes);
    expect(stl.bytes.byteLength).toBe(sb.expectedLength);
    expect(round(sb.min)).toEqual(round(lo));
    expect(round(sb.max)).toEqual(round(hi));
    expect(sb.max[2]).toBeLessThanOrEqual(100); // the shelf board reaches z = 118 and is not exported

    const tmf = threeMfInfo((await service.exportRevision(roomId, repaired.id, "3mf")).bytes);
    expect(tmf.unit).toBe("millimeter");
    expect(tmf.objects).toHaveLength(1);
    expect(round(tmf.min)).toEqual(round(lo));
    expect(round(tmf.max)).toEqual(round(hi));
    expect(tmf.triangles).toBe(sb.triangles);
  });
});
