// Exports: parts only, millimetres, merged printable body, named by room and revision.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_PROMPTS } from "../../src/shared/example.ts";
import { MINA, makeService, stlBounds, tempDir, threeMfInfo, glbInfo } from "../helpers.ts";

const tmp = tempDir();
const ctx = makeService(tmp.dir);
let roomId = "";
let revId = "";

beforeAll(async () => {
  const { service } = ctx;
  const room = service.createRoom("USB hub desk mount", MINA);
  roomId = room.room.id;
  const ex = await service.loadExample(roomId, { author: MINA, baseRevisionId: room.current.id });
  const res = await service.proposeFromPrompt(roomId, { author: MINA, prompt: DEMO_PROMPTS.build, baseRevisionId: ex.id, selectedPartId: null, socketId: null });
  if (res.kind !== "proposal") throw new Error("expected proposal");
  revId = service.applyProposal(res.proposal.id, MINA).id;
});
afterAll(async () => {
  await ctx.close();
  tmp.cleanup();
});

describe("export", () => {
  it("STL: one merged body in millimetres; reference volumes are absent", async () => {
    const out = await ctx.service.exportRevision(roomId, revId, "stl");
    expect(out.filename).toBe("usb-hub-desk-mount-r3.stl");
    const b = stlBounds(out.bytes);
    expect(out.bytes.byteLength).toBe(b.expectedLength);
    // Mount envelope: base 136 × 44 mm, walls 18 mm tall.
    expect(b.min.map((v) => Math.round(v * 1000) / 1000)).toEqual([-50, -22, 0]);
    expect(b.max.map((v) => Math.round(v * 1000) / 1000)).toEqual([86, 22, 18]);
    // Same single body as the 3MF (which names its objects): no reference boxes were added.
    const tmf = threeMfInfo((await ctx.service.exportRevision(roomId, revId, "3mf")).bytes);
    expect(b.triangles).toBe(tmf.triangles);
  });

  it("3MF declares millimetres and contains only the merged part body", async () => {
    const out = await ctx.service.exportRevision(roomId, revId, "3mf");
    expect(out.filename).toBe("usb-hub-desk-mount-r3.3mf");
    const info = threeMfInfo(out.bytes);
    expect(info.unit).toBe("millimeter");
    expect(info.objects).toHaveLength(1); // one merged body; no reference objects
    expect(info.min).toEqual([-50, -22, 0]);
    expect(info.max).toEqual([86, 22, 18]);
  });

  it("GLB download has one node per part and no reference volumes", async () => {
    const out = await ctx.service.exportRevision(roomId, revId, "glb");
    const names = glbInfo(out.bytes).nodes.map((n) => n.name);
    expect(names.every((n) => n.startsWith("p_"))).toBe(true);
    expect(names).toHaveLength(5);
  });
});
