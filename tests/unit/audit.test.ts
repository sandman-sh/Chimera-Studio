// Bug-audit regressions: lifecycle, concurrency, validation, export and fit edge cases over the real HTTP server.
import { afterEach, describe, expect, it } from "vitest";
import type { ProposalDTO, RevisionDTO, RoomState } from "../../src/shared/api.ts";
import { FixtureProvider } from "../../src/server/ai/fixture.ts";
import { startServer } from "../../src/server/index.ts";
import { MINA, THEO, tempDir } from "../helpers.ts";
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
async function boot() {
  const tmp = tempDir();
  cleanups.push(tmp.cleanup);
  const s = await startServer({ port: 0, host: "127.0.0.1", dataDir: tmp.dir, dev: false, ai: new FixtureProvider() });
  cleanups.push(() => s.close());
  return { ...s, url: `http://127.0.0.1:${s.port}` };
}
type Err = { error: { code: string; message: string; action?: string } };
async function raw<T>(base: string, method: string, path: string, body?: string): Promise<{ status: number; data: T; res: Response }> {
  const res = await fetch(base + path, { method, headers: body ? { "content-type": "application/json" } : undefined, body });
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, data: (type.includes("json") ? await res.json() : null) as T, res };
}
const http = <T>(base: string, method: string, path: string, body?: unknown) => raw<T>(base, method, path, body === undefined ? undefined : JSON.stringify(body));
const box = (over: Record<string, unknown> = {}) => ({
  type: "add_box", key: "a", name: "Block", size: { width: 10, depth: 10, height: 10 }, position: { x: 0, y: 0, z: 0 }, ...over,
});
async function newRoom(url: string) {
  const r = await http<RoomState>(url, "POST", "/api/rooms", { author: MINA });
  return { roomId: r.data.room.id, rev: r.data.current };
}
const edit = (url: string, roomId: string, baseRevisionId: string, operations: unknown[], author = MINA) =>
  http<RevisionDTO & Err>(url, "POST", `/api/rooms/${roomId}/edits`, { author, baseRevisionId, operations });
const propose = (url: string, roomId: string, baseRevisionId: string, operations: unknown[]) =>
  http<{ proposal: ProposalDTO } & Err>(url, "POST", `/api/rooms/${roomId}/proposals/operations`, {
    author: MINA, baseRevisionId, operations, summary: null, source: "manual",
  });
describe("lifecycle", () => {
  it("unknown and malformed room ids give 404 with a recovery action, never a 500", async () => {
    const srv = await boot();
    for (const id of ["short", "AAAAAAAAAAAA", "a".repeat(40), "bad%20id%20here"]) {
      const r = await http<Err>(srv.url, "GET", `/api/rooms/${id}`);
      expect(r.status, id).toBe(404);
      expect(r.data.error.code).toBe("not_found");
    }
    const edit404 = await edit(srv.url, "AAAAAAAAAAAA", "rev_0123456789abcdef", [box()]);
    expect(edit404.status).toBe(404);
  });
  it("discarding an unknown or malformed proposal id is a 404, and discarding twice is harmless", async () => {
    const srv = await boot();
    expect((await http<Err>(srv.url, "POST", "/api/proposals/prop_0123456789abcdef/discard", {})).status).toBe(404);
    const bad = await http<Err>(srv.url, "POST", "/api/proposals/nope/discard", {});
    expect(bad.status).toBe(404);
    expect(bad.data.error.code).toBe("not_found");
    const { roomId, rev } = await newRoom(srv.url);
    const p = await propose(srv.url, roomId, rev.id, [box()]);
    expect((await http(srv.url, "POST", `/api/proposals/${p.data.proposal.id}/discard`, {})).status).toBe(200);
    expect((await http(srv.url, "POST", `/api/proposals/${p.data.proposal.id}/discard`, {})).status).toBe(200);
    const applyAfter = await http<Err>(srv.url, "POST", `/api/proposals/${p.data.proposal.id}/apply`, { author: MINA });
    expect(applyAfter.status).toBe(409);
    expect(applyAfter.data.error.code).toBe("proposal_closed");
  });
});
describe("concurrency", () => {
  it("two simultaneous applies on one base: exactly one revision, one 409 stale_base, loser marked stale", async () => {
    const srv = await boot();
    const { roomId, rev } = await newRoom(srv.url);
    const a = await propose(srv.url, roomId, rev.id, [box({ name: "A" })]);
    const b = await propose(srv.url, roomId, rev.id, [box({ name: "B" })]);
    const [ra, rb] = await Promise.all([
      http<Err>(srv.url, "POST", `/api/proposals/${a.data.proposal.id}/apply`, { author: MINA }),
      http<Err>(srv.url, "POST", `/api/proposals/${b.data.proposal.id}/apply`, { author: THEO }),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    const loser = ra.status === 409 ? ra : rb;
    expect(loser.data.error.code).toBe("stale_base");
    const state = (await http<RoomState>(srv.url, "GET", `/api/rooms/${roomId}`)).data;
    expect(state.history.map((h) => h.number)).toEqual([2, 1]);
    const loserId = ra.status === 409 ? a.data.proposal.id : b.data.proposal.id;
    const retry = await http<Err>(srv.url, "POST", `/api/proposals/${loserId}/apply`, { author: MINA });
    expect(retry.status).toBe(409);
    expect(retry.data.error.code).toBe("stale_base");
  });
  it("a direct edit racing an apply on the same base: one wins, the other gets stale_base and nothing extra commits", async () => {
    const srv = await boot();
    const { roomId, rev } = await newRoom(srv.url);
    const p = await propose(srv.url, roomId, rev.id, [box({ name: "A" })]);
    const [r1, r2] = await Promise.all([
      http<Err>(srv.url, "POST", `/api/proposals/${p.data.proposal.id}/apply`, { author: MINA }),
      edit(srv.url, roomId, rev.id, [box({ name: "B" })], THEO),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const state = (await http<RoomState>(srv.url, "GET", `/api/rooms/${roomId}`)).data;
    expect(state.history).toHaveLength(2);
    expect(state.current.scene.parts).toHaveLength(1);
  });
  it("undo with nothing earlier is a 409 nothing_to_undo; undo walks back across a requirement edit", async () => {
    const srv = await boot();
    const { roomId, rev } = await newRoom(srv.url);
    const none = await http<Err>(srv.url, "POST", `/api/rooms/${roomId}/undo`, { author: MINA, baseRevisionId: rev.id });
    expect(none.status).toBe(409);
    expect(none.data.error.code).toBe("nothing_to_undo");
    const r2 = await edit(srv.url, roomId, rev.id, [
      { type: "add_reference", key: "v", name: "Plug", kind: "clearance", size: { width: 5, depth: 5, height: 5 }, position: { x: 50, y: 0, z: 0 }, requiredClearance: 2 },
    ]);
    const refId = r2.data.scene.references[0].id;
    const r3 = await edit(srv.url, roomId, r2.data.id, [{ type: "edit_reference", target: refId, size: null, position: null, kind: null, requiredClearance: 4 }]);
    expect(r3.data.scene.references[0].requiredClearance).toBe(4);
    const u = await http<RevisionDTO>(srv.url, "POST", `/api/rooms/${roomId}/undo`, { author: THEO, baseRevisionId: r3.data.id });
    expect(u.data.kind).toBe("undo");
    expect(u.data.number).toBe(4);
    expect(u.data.scene.references[0].requiredClearance).toBe(2);
    const u2 = await http<RevisionDTO>(srv.url, "POST", `/api/rooms/${roomId}/undo`, { author: THEO, baseRevisionId: u.data.id });
    expect(u2.data.scene.references).toHaveLength(0);
    // The original revisions are untouched.
    const old = await http<RevisionDTO>(srv.url, "GET", `/api/rooms/${roomId}/revisions/${r3.data.id}`);
    expect(old.data.scene.references[0].requiredClearance).toBe(4);
  });
  it("commits and stale races leave no staging buckets behind, only revision and preview files", async () => {
    const srv = await boot();
    const { roomId, rev } = await newRoom(srv.url);
    const [a, b] = await Promise.all([edit(srv.url, roomId, rev.id, [box()]), edit(srv.url, roomId, rev.id, [box({ name: "late" })], THEO)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const { readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dirs = readdirSync(join(srv.service.files.root, roomId));
    expect(dirs.filter((d) => d.startsWith("stage_"))).toEqual([]);
    expect(dirs.filter((d) => d.startsWith("rev_"))).toHaveLength(1);
  });
});
describe("input validation at the HTTP boundary", () => {
  it("rejects missing, zero, negative, tiny, huge and non-finite numbers without committing", async () => {
    const srv = await boot();
    const { roomId, rev } = await newRoom(srv.url);
    const size = (v: unknown) => ({ width: v, depth: 10, height: 10 });
    const cases: [string, unknown][] = [
      ["missing", undefined], ["zero", 0], ["negative", -5], ["0.05", 0.05], ["1e-9", 1e-9], ["huge", 1e9],
      ["NaN string", "NaN"], ["1e999 string", "1e999"], ["null", null], ["bool", true],
    ];
    for (const [label, v] of cases) {
      const r = await edit(srv.url, roomId, rev.id, [box({ size: size(v) })]);
      expect(r.status, label).toBe(400);
      expect(r.data.error.code, label).toBe("bad_request");
    }
    const state = (await http<RoomState>(srv.url, "GET", `/api/rooms/${roomId}`)).data;
    expect(state.history).toHaveLength(1);
  });
  it("a JSON literal 1e999 parses to Infinity and is rejected for dimensions, positions and requiredClearance", async () => {
    const srv = await boot();
    const { roomId, rev } = await newRoom(srv.url);
    const body = (op: string) => `{"author":{"id":"c_mina000000","name":"Mina"},"baseRevisionId":"${rev.id}","operations":[${op}]}`;
    const refOp = (fields: string) =>
      `{"type":"add_reference","key":"v","name":"V","kind":"clearance","size":{"width":5,"depth":5,"height":5},"position":{"x":0,"y":0,"z":0}${fields}}`;
    const ops = [
      `{"type":"add_box","key":"a","name":"A","size":{"width":1e999,"depth":10,"height":10},"position":{"x":0,"y":0,"z":0}}`,
      `{"type":"add_box","key":"a","name":"A","size":{"width":10,"depth":10,"height":10},"position":{"x":1e999,"y":0,"z":0}}`,
      `{"type":"add_box","key":"a","name":"A","size":{"width":10,"depth":10,"height":10},"position":{"x":-1e999,"y":0,"z":0}}`,
      refOp(`,"requiredClearance":1e999`),
      refOp(`,"requiredClearance":-1e999`),
    ];
    for (const op of ops) {
      const r = await raw<Err>(srv.url, "POST", `/api/rooms/${roomId}/edits`, body(op));
      expect(r.status, op).toBe(400);
      expect(r.data.error.code).toBe("bad_request");
    }
  });
  it("a fractional requiredClearance is stored as given, and one that rounds to 0 is not reported as a requirement", async () => {
    const srv = await boot();
    const { roomId, rev } = await newRoom(srv.url);
    const ref = (requiredClearance: number) => ({
      type: "add_reference", key: "v", name: "Plug", kind: "clearance", size: { width: 5, depth: 5, height: 5 }, position: { x: 50, y: 0, z: 0 }, requiredClearance,
    });
    const ok = await edit(srv.url, roomId, rev.id, [ref(0.05)]);
    expect(ok.status).toBe(200);
    expect(ok.data.scene.references[0].requiredClearance).toBe(0.05);
    const tiny = await edit(srv.url, roomId, ok.data.id, [{ ...ref(1e-9), key: "w", name: "Plug 2" }]);
    expect(tiny.status).toBe(200);
    const stored = tiny.data.scene.references.find((r) => r.name === "Plug 2")!;
    expect(stored.requiredClearance).toBeUndefined();
    expect(tiny.data.changes[0]).not.toMatch(/required clearance/);
  });
  it("body size limit and invalid JSON give clean 4xx errors", async () => {
    const srv = await boot();
    const bad = await raw<Err>(srv.url, "POST", "/api/rooms", "{not json");
    expect(bad.status).toBe(400);
    const big = await raw<Err>(srv.url, "POST", "/api/rooms", JSON.stringify({ author: MINA, name: "x".repeat(400_000) }));
    expect(big.status).toBe(413);
  });
});
describe("export", () => {
  it("an old revision exports that revision's scene under <room>-r<n>, and an empty scene is a clean 422", async () => {
    const srv = await boot();
    const created = await http<RoomState>(srv.url, "POST", "/api/rooms", { author: MINA, name: "My Room" });
    const roomId = created.data.room.id;
    const r1 = created.data.current;
    const empty = await http<Err>(srv.url, "GET", `/api/rooms/${roomId}/revisions/${r1.id}/export?format=stl`);
    expect(empty.status).toBe(422);
    expect(empty.data.error.message).toMatch(/no parts/i);
    expect(empty.data.error.action).toBeTruthy();
    const r2 = await edit(srv.url, roomId, r1.id, [box({ size: { width: 10, depth: 10, height: 10 } })]);
    const r3 = await edit(srv.url, roomId, r2.data.id, [{ type: "resize", target: r2.data.scene.parts[0].id, dimension: "width", value: 40, anchor: "center" }]);
    const old = await raw<unknown>(srv.url, "GET", `/api/rooms/${roomId}/revisions/${r2.data.id}/export?format=stl`);
    const cur = await raw<unknown>(srv.url, "GET", `/api/rooms/${roomId}/revisions/${r3.data.id}/export?format=stl`);
    expect(old.res.headers.get("content-disposition")).toContain('filename="my-room-r2.stl"');
    expect(cur.res.headers.get("content-disposition")).toContain('filename="my-room-r3.stl"');
    const widthOf = async (r: Response) => {
      const dv = new DataView(await r.arrayBuffer());
      let min = Infinity, max = -Infinity;
      for (let i = 0; i < dv.getUint32(80, true); i++) for (let v = 0; v < 3; v++) {
        const x = dv.getFloat32(84 + i * 50 + 12 + v * 12, true);
        min = Math.min(min, x); max = Math.max(max, x);
      }
      return Math.round((max - min) * 1000) / 1000;
    };
    expect(await widthOf(old.res)).toBe(10);
    expect(await widthOf(cur.res)).toBe(40);
    const wrongRoom = await http<Err>(srv.url, "GET", `/api/rooms/AAAAAAAAAAAA/revisions/${r2.data.id}/export?format=stl`);
    expect(wrongRoom.status).toBe(404);
    expect((await http<Err>(srv.url, "GET", `/api/rooms/${roomId}/revisions/${r2.data.id}/export?format=obj`)).status).toBe(400);
  });
});
