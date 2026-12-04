// HTTP + Socket.IO end to end on a real server instance: two clients, revision broadcast, presence, restart.
import { afterEach, describe, expect, it } from "vitest";
import { io, type Socket } from "socket.io-client";
import type { PresenceEntry, RevisionNotice, RoomState } from "../../src/shared/api.ts";
import { DEMO_PROMPTS } from "../../src/shared/example.ts";
import { FixtureProvider } from "../../src/server/ai/fixture.ts";
import { startServer } from "../../src/server/index.ts";
import { MINA, THEO, tempDir } from "../helpers.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function boot(dir: string) {
  const s = await startServer({ port: 0, host: "127.0.0.1", dataDir: dir, dev: false, ai: new FixtureProvider() });
  return { ...s, url: `http://127.0.0.1:${s.port}` };
}

async function http<T>(base: string, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const r = await fetch(base + path, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: (await r.json()) as T };
}

function client(url: string): Promise<Socket> {
  const s = io(url, { transports: ["websocket"], forceNew: true });
  cleanups.push(() => void s.close());
  return new Promise((res) => s.on("connect", () => res(s)));
}

function next<T>(s: Socket, event: string, pred: (v: T) => boolean = () => true): Promise<T> {
  return new Promise((res) => {
    const h = (v: T) => {
      if (pred(v)) {
        s.off(event, h);
        res(v);
      }
    };
    s.on(event, h);
  });
}

describe("server", () => {
  it("two clients join a room, see presence and receive each other's revisions", async () => {
    const tmp = tempDir();
    cleanups.push(tmp.cleanup);
    const srv = await boot(tmp.dir);
    cleanups.push(() => srv.close());

    const created = await http<RoomState>(srv.url, "POST", "/api/rooms", { author: MINA });
    expect(created.status).toBe(201);
    const roomId = created.data.room.id;

    const a = await client(srv.url);
    const b = await client(srv.url);
    const joinA = await a.emitWithAck("room:join", { roomId, clientId: MINA.id, name: MINA.name });
    expect(joinA.ok).toBe(true);
    const presence = next<PresenceEntry[]>(a, "presence", (l) => l.length === 2);
    const joinB = await b.emitWithAck("room:join", { roomId, clientId: THEO.id, name: THEO.name });
    expect(joinB.currentRevisionId).toBe(created.data.current.id);
    expect((await presence).map((p) => p.name).sort()).toEqual(["Mina", "Theo"]);

    // A loads the example; B is notified with id, summary, fit and GLB location.
    const seenByB = next<RevisionNotice>(b, "revision:new");
    const ex = await http<{ id: string }>(srv.url, "POST", `/api/rooms/${roomId}/example`, { author: MINA, baseRevisionId: created.data.current.id });
    const n1 = await seenByB;
    expect(n1.revision.id).toBe(ex.data.id);
    expect(n1.sceneSummary).toEqual({ parts: 0, references: 2 });

    // A proposes and applies the mount; B sees r3 and can fetch it.
    const prop = await http<{ kind: string; proposal: { id: string } }>(srv.url, "POST", `/api/rooms/${roomId}/proposals`, {
      author: MINA, prompt: DEMO_PROMPTS.build, baseRevisionId: ex.data.id, selectedPartId: null, socketId: a.id,
    });
    expect(prop.data.kind).toBe("proposal");
    const seen3 = next<RevisionNotice>(b, "revision:new");
    await http(srv.url, "POST", `/api/proposals/${prop.data.proposal.id}/apply`, { author: MINA });
    const n3 = await seen3;
    expect(n3.revision.number).toBe(3);
    expect(n3.revision.fitStatus).toBe("clear");
    expect(n3.glbUrl).toMatch(/^\/files\/.+\/model\.glb$/);
    const glb = await fetch(srv.url + n3.glbUrl!);
    expect(glb.headers.get("content-type")).toBe("model/gltf-binary");

    // B edits; A is notified; B's latest action shows in presence.
    const state = (await http<RoomState>(srv.url, "GET", `/api/rooms/${roomId}`)).data;
    const wall = state.current.scene.parts.find((p) => p.name === "Right wall")!;
    const seenByA = next<RevisionNotice>(a, "revision:new");
    const lastAction = next<PresenceEntry[]>(a, "presence", (l) => !!l.find((p) => p.name === "Theo")?.lastAction);
    const p4 = await http<{ proposal: { id: string } }>(srv.url, "POST", `/api/rooms/${roomId}/proposals`, {
      author: THEO, prompt: DEMO_PROMPTS.moveWall, baseRevisionId: state.current.id, selectedPartId: wall.id, socketId: b.id,
    });
    await http(srv.url, "POST", `/api/proposals/${p4.data.proposal.id}/apply`, { author: THEO });
    expect((await seenByA).revision).toMatchObject({ number: 4, fitStatus: "blocked", author: THEO });
    expect((await lastAction).find((p) => p.name === "Theo")!.lastAction).toBe("r4 · Right wall moved 4 mm inward");
  });

  it("validates input at the boundary and hides internals", async () => {
    const tmp = tempDir();
    cleanups.push(tmp.cleanup);
    const srv = await boot(tmp.dir);
    cleanups.push(() => srv.close());
    const bad = await http<{ error: { code: string } }>(srv.url, "POST", "/api/rooms", { author: { id: "x", name: "" } });
    expect(bad.status).toBe(400);
    expect(bad.data.error.code).toBe("bad_request");
    const missing = await http<{ error: { code: string } }>(srv.url, "GET", "/api/rooms/doesnotexist1");
    expect(missing.status).toBe(404);
    const traversal = await fetch(`${srv.url}/files/..%2F..%2Fetc/rev_0000000000000000/model.glb`);
    expect(traversal.status).toBe(404);
  });

  it("a restarted server serves the same rooms and revisions", async () => {
    const tmp = tempDir();
    cleanups.push(tmp.cleanup);
    const first = await boot(tmp.dir);
    const created = await http<RoomState>(first.url, "POST", "/api/rooms", { author: MINA });
    const roomId = created.data.room.id;
    const ex = await http<{ id: string }>(first.url, "POST", `/api/rooms/${roomId}/example`, { author: MINA, baseRevisionId: created.data.current.id });
    await first.close();
    const second = await boot(tmp.dir);
    cleanups.push(() => second.close());
    const state = await http<RoomState>(second.url, "GET", `/api/rooms/${roomId}`);
    expect(state.status).toBe(200);
    expect(state.data.current.id).toBe(ex.data.id);
    expect(state.data.current.scene.references.map((r) => r.name)).toEqual(["USB hub", "Cable space"]);
  });
  it("a required clearance is validated at the boundary, broadcast to a second client and survives a restart", async () => {
    const tmp = tempDir();
    cleanups.push(tmp.cleanup);
    const first = await boot(tmp.dir);
    const created = await http<RoomState>(first.url, "POST", "/api/rooms", { author: MINA });
    const roomId = created.data.room.id;
    const a = await client(first.url);
    const b = await client(first.url);
    await a.emitWithAck("room:join", { roomId, clientId: MINA.id, name: MINA.name });
    await b.emitWithAck("room:join", { roomId, clientId: THEO.id, name: THEO.name });
    const seenExample = next<RevisionNotice>(b, "revision:new");
    const ex = await http<{ id: string }>(first.url, "POST", `/api/rooms/${roomId}/example`, { author: MINA, baseRevisionId: created.data.current.id, example: "shelf-bracket" });
    await seenExample;
    const fresh = (await http<RoomState>(first.url, "GET", `/api/rooms/${roomId}`)).data;
    const path = fresh.current.scene.references.find((r) => r.name === "Screwdriver path")!;
    const shelf = fresh.current.scene.references.find((r) => r.name === "Shelf board")!;
    expect(path.requiredClearance).toBe(1);
    const edit = (target: string, requiredClearance: number) => http<{ error?: { code: string } } & { id?: string }>(first.url, "POST", `/api/rooms/${roomId}/edits`, {
      author: THEO, baseRevisionId: ex.data.id, operations: [{ type: "edit_reference", target, size: null, position: null, kind: null, requiredClearance }],
    });
    // Out of range is a schema error; a requirement on a reference object is a semantic error. Neither commits.
    expect((await edit(path.id, 51)).status).toBe(400);
    expect((await edit(path.id, -1)).status).toBe(400);
    const onObject = await edit(shelf.id, 2);
    expect(onObject.status).toBeGreaterThanOrEqual(400);
    expect(onObject.status).toBeLessThan(500);
    expect((await http<RoomState>(first.url, "GET", `/api/rooms/${roomId}`)).data.current.id).toBe(ex.data.id);
    // A valid edit is broadcast; the other client fetches the revision and sees the new requirement.
    const seen = next<RevisionNotice>(a, "revision:new");
    const ok = await edit(path.id, 2.5);
    expect(ok.status, JSON.stringify(ok.data)).toBe(200);
    const notice = await seen;
    const rev = await http<RoomState["current"]>(first.url, "GET", `/api/rooms/${roomId}/revisions/${notice.revision.id}`);
    expect(rev.data.scene.references.find((r) => r.name === "Screwdriver path")!.requiredClearance).toBe(2.5);
    await first.close();
    const second = await boot(tmp.dir);
    cleanups.push(() => second.close());
    const state = await http<RoomState>(second.url, "GET", `/api/rooms/${roomId}`);
    expect(state.data.current.scene.references.find((r) => r.name === "Screwdriver path")!.requiredClearance).toBe(2.5);
  });
});