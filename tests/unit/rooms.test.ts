// Room rules: preview vs commit, base-revision checks, concurrent applies, undo, failures, persistence.
import { afterEach, describe, expect, it } from "vitest";
import { DEMO_PROMPTS } from "../../src/shared/example.ts";
import { MetaProvider } from "../../src/server/ai/meta.ts";
import { ServiceError } from "../../src/server/rooms.ts";
import { MINA, THEO, makeService, tempDir } from "../helpers.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

function setup() {
  const tmp = tempDir();
  const ctx = makeService(tmp.dir);
  cleanups.push(tmp.cleanup, () => ctx.close());
  return { ...ctx, dir: tmp.dir };
}

async function demoRoom(service: ReturnType<typeof setup>["service"]) {
  const room = service.createRoom("Hub mount", MINA);
  const roomId = room.room.id;
  const ex = await service.loadExample(roomId, { author: MINA, baseRevisionId: room.current.id });
  const res = await service.proposeFromPrompt(roomId, { author: MINA, prompt: DEMO_PROMPTS.build, baseRevisionId: ex.id, selectedPartId: null, socketId: null });
  if (res.kind !== "proposal") throw new Error("expected proposal");
  const r3 = service.applyProposal(res.proposal.id, MINA);
  const wall = r3.scene.parts.find((p) => p.name === "Right wall")!;
  return { roomId, r3, wall };
}

async function expectServiceError(p: Promise<unknown> | (() => unknown), code: string) {
  try {
    await (typeof p === "function" ? p() : p);
  } catch (e) {
    expect(e).toBeInstanceOf(ServiceError);
    expect((e as ServiceError).code).toBe(code);
    return e as ServiceError;
  }
  throw new Error(`expected ${code}`);
}

describe("preview and commit", () => {
  it("runs the full demo: blocked move, Fit Lab cutout clears, history records who did what", async () => {
    const { service } = setup();
    const { roomId, r3, wall } = await demoRoom(service);
    expect(r3.number).toBe(3);
    expect(r3.fitStatus).toBe("clear");

    const move = await service.proposeFromPrompt(roomId, { author: THEO, prompt: DEMO_PROMPTS.moveWall, baseRevisionId: r3.id, selectedPartId: wall.id, socketId: null });
    if (move.kind !== "proposal") throw new Error("expected proposal");
    expect(move.proposal.summary).toBe("Right wall moved 4 mm inward");
    expect(move.proposal.fitStatus).toBe("blocked");
    // A proposal is not shared state.
    expect(service.state(roomId).current.id).toBe(r3.id);

    const r4 = service.applyProposal(move.proposal.id, THEO);
    expect(r4).toMatchObject({ number: 4, parentId: r3.id, fitStatus: "blocked", author: THEO });

    const cut = await service.proposeOperations(roomId, {
      author: MINA,
      baseRevisionId: r4.id,
      operations: [{ type: "cut_from_reference", target: wall.id, reference: "ref_2", margin: 0.5 }],
      summary: null,
      source: "fit",
      socketId: null,
    });
    expect(cut.fitStatus).toBe("clear");
    const r5 = service.applyProposal(cut.id, MINA);
    expect(r5.fitStatus).toBe("clear");
    const hist = service.state(roomId).history;
    expect(hist.map((h) => [h.number, h.author.name, h.kind])).toEqual([
      [5, "Mina", "fit"],
      [4, "Theo", "edit"],
      [3, "Mina", "edit"],
      [2, "Mina", "example"],
      [1, "Mina", "initial"],
    ]);
  });

  it("a stale preview cannot overwrite a newer revision", async () => {
    const { service } = setup();
    const { roomId, r3, wall } = await demoRoom(service);
    const theirs = await service.proposeFromPrompt(roomId, { author: THEO, prompt: DEMO_PROMPTS.moveWall, baseRevisionId: r3.id, selectedPartId: wall.id, socketId: null });
    const mine = await service.proposeFromPrompt(roomId, { author: MINA, prompt: "Round edges by 1 mm", baseRevisionId: r3.id, selectedPartId: wall.id, socketId: null });
    if (theirs.kind !== "proposal" || mine.kind !== "proposal") throw new Error("expected proposals");
    const r4 = service.applyProposal(theirs.proposal.id, THEO);
    const err = await expectServiceError(() => service.applyProposal(mine.proposal.id, MINA), "stale_base");
    expect(err.status).toBe(409);
    expect(err.extra.currentRevisionId).toBe(r4.id);
    expect(service.state(roomId).current.id).toBe(r4.id);
    // Regenerating rebuilds against r4 and can then be applied.
    const regen = await service.regenerate(mine.proposal.id, { author: MINA, socketId: null });
    if (regen.kind !== "proposal") throw new Error("expected proposal");
    expect(regen.proposal.baseRevisionId).toBe(r4.id);
    const r5 = service.applyProposal(regen.proposal.id, MINA);
    expect(r5.scene.parts.find((p) => p.id === wall.id)!.position.x).toBe(80); // Theo's move survived
  });

  it("concurrent direct edits on the same base produce exactly one revision", async () => {
    const { service } = setup();
    const { roomId, r3, wall } = await demoRoom(service);
    const results = await Promise.allSettled([
      service.commitDirect(roomId, { author: MINA, baseRevisionId: r3.id, operations: [{ type: "resize", target: wall.id, dimension: "height", value: 6, anchor: "min" }] }),
      service.commitDirect(roomId, { author: THEO, baseRevisionId: r3.id, operations: [{ type: "move", target: wall.id, axis: "y", distance: 2 }] }),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect((failed[0].reason as ServiceError).code).toBe("stale_base");
    expect(service.state(roomId).current.number).toBe(4);
  });

  it("an invalid or failing edit leaves the committed revision and its downloads untouched", async () => {
    const { service } = setup();
    const { roomId, r3, wall } = await demoRoom(service);
    await expectServiceError(
      service.commitDirect(roomId, { author: MINA, baseRevisionId: r3.id, operations: [{ type: "edge_treatment", target: wall.id, selector: "vertical", style: "round", size: 30 }] }),
      "invalid_operation",
    );
    const geo = await expectServiceError(
      service.commitDirect(roomId, {
        author: MINA,
        baseRevisionId: r3.id,
        operations: [{ type: "cut_rect", target: wall.id, name: "Huge", size: { width: 50, depth: 80, height: 30 }, center: { x: 84, y: 0, z: 4 } }],
      }),
      "geometry_failed",
    );
    expect(geo.extra.stepLabel).toBe("Cut Huge in Right wall");
    const state = service.state(roomId);
    expect(state.current.id).toBe(r3.id);
    expect(service.readFile(roomId, r3.id, "model.glb")?.byteLength).toBeGreaterThan(1000);
    const stl = await service.exportRevision(roomId, r3.id, "stl");
    expect(stl.bytes.byteLength).toBeGreaterThan(1000);
  });

  it("undo is a new shared revision that walks back", async () => {
    const { service } = setup();
    const { roomId, r3, wall } = await demoRoom(service);
    const r4 = await service.commitDirect(roomId, { author: THEO, baseRevisionId: r3.id, operations: [{ type: "move", target: wall.id, axis: "x", distance: -4 }] });
    expect(r4.fitStatus).toBe("blocked");
    const r5 = await service.undo(roomId, { author: MINA, baseRevisionId: r4.id });
    expect(r5).toMatchObject({ number: 5, kind: "undo", fitStatus: "clear" });
    expect(r5.scene).toEqual(r3.scene);
    const r6 = await service.undo(roomId, { author: MINA, baseRevisionId: r5.id });
    expect(r6.scene.parts).toHaveLength(0); // back to the example (references only)
    expect(r6.scene.references).toHaveLength(2);
    await expectServiceError(service.undo(roomId, { author: MINA, baseRevisionId: r4.id }), "stale_base");
  });

  it("clarifying questions do not create proposals", async () => {
    const { service } = setup();
    const { roomId, r3 } = await demoRoom(service);
    const res = await service.proposeFromPrompt(roomId, { author: THEO, prompt: DEMO_PROMPTS.moveWall, baseRevisionId: r3.id, selectedPartId: null, socketId: null });
    expect(res.kind).toBe("clarify");
    expect(service.state(roomId).current.id).toBe(r3.id);
  });
});

describe("persistence", () => {
  it("rooms and revisions survive a restart; revisions are immutable", async () => {
    const tmp = tempDir();
    cleanups.push(tmp.cleanup);
    const first = makeService(tmp.dir);
    const { roomId, r3 } = await demoRoom(first.service);
    expect(() => first.db.sql.prepare("UPDATE revisions SET summary = 'x' WHERE id = ?").run(r3.id)).toThrow(/immutable/);
    expect(() => first.db.sql.prepare("DELETE FROM revisions WHERE id = ?").run(r3.id)).toThrow(/immutable/);
    await first.close();

    const second = makeService(tmp.dir);
    cleanups.push(() => second.close());
    const state = second.service.state(roomId);
    expect(state.current.id).toBe(r3.id);
    expect(state.current.scene).toEqual(r3.scene);
    expect(state.history).toHaveLength(3);
    // Rebuild from the saved scene alone (no AI) and export.
    const out = await second.service.exportRevision(roomId, r3.id, "3mf");
    expect(out.bytes.byteLength).toBeGreaterThan(1000);
  });
});

describe("required clearance persistence", () => {
  it("survives a restart and stays in the immutable revision history", async () => {
    const tmp = tempDir();
    cleanups.push(tmp.cleanup);
    const first = makeService(tmp.dir);
    const room = first.service.createRoom("Shelf", MINA);
    const ex = await first.service.loadExample(room.room.id, { author: MINA, baseRevisionId: room.current.id, example: "shelf-bracket" });
    const path = ex.scene.references.find((r) => r.name === "Screwdriver path")!;
    const r3 = await first.service.commitDirect(room.room.id, {
      author: MINA,
      baseRevisionId: ex.id,
      operations: [{ type: "edit_reference", target: path.id, size: null, position: null, kind: null, requiredClearance: 3 }],
    });
    await first.close();
    const second = makeService(tmp.dir);
    cleanups.push(() => second.close());
    const state = second.service.state(room.room.id);
    expect(state.current.id).toBe(r3.id);
    expect(state.current.scene.references.find((r) => r.id === path.id)!.requiredClearance).toBe(3);
    expect(second.service.revision(room.room.id, ex.id).scene.references.find((r) => r.id === path.id)!.requiredClearance).toBe(1);
  });
});

describe("AI unavailable", () => {  it("explains the missing key; direct edits, example and export keep working", async () => {
    const tmp = tempDir();
    cleanups.push(tmp.cleanup);
    const ctx = makeService(tmp.dir, new MetaProvider({ apiKey: undefined, baseUrl: "https://example.invalid", model: "m", reasoningEffort: "low", timeoutMs: 1000 }));
    cleanups.push(() => ctx.close());
    const room = ctx.service.createRoom("No AI", MINA);
    expect(room.ai.configured).toBe(false);
    expect(room.ai.reason).toContain("META_API_KEY");
    const ex = await ctx.service.loadExample(room.room.id, { author: MINA, baseRevisionId: room.current.id });
    const err = await expectServiceError(
      ctx.service.proposeFromPrompt(room.room.id, { author: MINA, prompt: DEMO_PROMPTS.build, baseRevisionId: ex.id, selectedPartId: null, socketId: null }),
      "ai_unavailable",
    );
    expect(err.status).toBe(503);
    const r3 = await ctx.service.commitDirect(room.room.id, {
      author: MINA,
      baseRevisionId: ex.id,
      operations: [{ type: "add_box", key: "b", name: "Block", size: { width: 20, depth: 20, height: 4 }, position: { x: 0, y: 0, z: 2 } }],
    });
    expect((await ctx.service.exportRevision(room.room.id, r3.id, "stl")).bytes.byteLength).toBeGreaterThan(84);
  });
});
