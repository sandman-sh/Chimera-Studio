// Bug-audit regressions for Fit Lab edge cases, geometry failures and the AI error boundary.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { loadForma } from "forma-3d";
import { compileParts } from "../../src/server/geometry/compile.ts";
import { fitCheck } from "../../src/server/geometry/forma-run.ts";
import { GeometryEngine } from "../../src/server/geometry/engine.ts";
import { AiError, type AiProvider } from "../../src/server/ai/provider.ts";
import { ServiceError } from "../../src/server/rooms.ts";
import type { Scene } from "../../src/shared/scene.ts";
import { emptyScene } from "../../src/shared/scene.ts";
import { apply, MINA, makeService, tempDir } from "../helpers.ts";
const geo = new GeometryEngine();
afterAll(() => geo.close());
const part = (over: Record<string, unknown> = {}) => ({
  type: "add_box", key: "p", name: "Plate", size: { width: 10, depth: 10, height: 10 }, position: { x: 0, y: 0, z: 0 }, ...over,
}) as never;
const ref = (gap: number, requiredClearance: number | null, kind: "object" | "clearance" = "clearance") =>
  ({
    type: "add_reference", key: "r", name: "Volume", kind, size: { width: 2, depth: 10, height: 10 },
    position: { x: 5 + gap + 1, y: 0, z: 0 }, requiredClearance,
  }) as never;
async function fit(scene: Scene) {
  const out = await geo.build(scene);
  if (!out.ok) throw new Error(out.error.message);
  return out.fit!;
}
describe("tolerance and requirement edges", () => {
  it("gap 0.049 touches, gap 0.051 is clear, with and without a requirement", async () => {
    const base = apply(emptyScene(), [part()]);
    const t = await fit(apply(base, [ref(0.049, null)]));
    expect(t.pairs[0].status).toBe("touching");
    expect(t.status).toBe("touching");
    const c = await fit(apply(base, [ref(0.051, null)]));
    expect(c.pairs[0].status).toBe("clear");
    expect(c.status).toBe("clear");
    // A requirement never turns a touching pair into too_close: touching outranks it.
    const tr = await fit(apply(base, [ref(0.049, 1)]));
    expect(tr.pairs[0].status).toBe("touching");
    expect(tr.pairs[0].requirementMet).toBe(false);
    expect(tr.status).toBe("touching");
    const cr = await fit(apply(base, [ref(0.051, 1)]));
    expect(cr.pairs[0].status).toBe("too_close");
    expect(cr.status).toBe("too_close");
  });
  it("touching a reference object stays Clear at room level; a requirement cannot sit on an object", async () => {
    const base = apply(emptyScene(), [part()]);
    const r = await fit(apply(base, [ref(0, null, "object")]));
    expect(r.pairs[0].status).toBe("touching");
    expect(r.status).toBe("clear");
  });
});
describe("approximate fallback", () => {
  it("when intersect() fails for a reason other than empty, the pair is Blocked with approximate: true", async () => {
    const scene = apply(emptyScene(), [part(), { ...(ref(-2, null) as object), position: { x: 4, y: 0, z: 0 } } as never]);
    const engine = await loadForma();
    const session = engine.createSession();
    try {
      session.setUnit("mm");
      for (const s of compileParts(scene)) session.eval(s.code, { strict: true });
      const flaky = new Proxy(session, {
        get(target, prop, receiver) {
          if (prop === "eval") {
            return (code: string, opts?: unknown) => {
              if (code.includes("x_fit_probe =")) throw new Error("boolean kernel failure");
              return target.eval(code, opts as never);
            };
          }
          const v = Reflect.get(target, prop, receiver);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      const report = fitCheck(flaky, scene);
      expect(report.pairs[0].status).toBe("blocked");
      expect(report.pairs[0].overlap?.approximate).toBe(true);
      expect(report.pairs[0].message).toContain("approximate");
      expect(report.status).toBe("blocked");
    } finally {
      session.free();
    }
  });
});
describe("geometry failures through the service", () => {
  it("a cut that removes the whole part fails cleanly: code, plain message, recovery action, nothing committed", async () => {
    const tmp = tempDir();
    const h = makeService(tmp.dir);
    try {
      const room = h.service.createRoom("t", MINA);
      const withParts = await h.service.commitDirect(room.room.id, { author: MINA, baseRevisionId: room.current.id, operations: [part(), ref(-2, null)] });
      const refId = withParts.scene.references[0].id;
      const partId = withParts.scene.parts[0].id;
      // The volume grown by the margin covers the whole plate, so nothing would remain.
      const err = await h.service
        .commitDirect(room.room.id, {
          author: MINA,
          baseRevisionId: withParts.id,
          operations: [{ type: "edit_reference", target: refId, size: { width: 30, depth: 30, height: 30 }, position: { x: 0, y: 0, z: 0 }, kind: null }, { type: "cut_from_reference", target: partId, reference: refId, margin: 1 }],
        })
        .catch((e) => e);
      expect(err).toBeInstanceOf(ServiceError);
      expect(err.code).toBe("geometry_failed");
      expect(err.status).toBe(422);
      expect(err.message).toMatch(/nothing of the part would be left/);
      expect(err.action).toBeTruthy();
      expect(h.service.state(room.room.id).current.id).toBe(withParts.id);
    } finally {
      await h.close();
      tmp.cleanup();
    }
  });
  it("a geometry timeout is reported with its code and a recovery action", async () => {
    const tmp = tempDir();
    const h = makeService(tmp.dir);
    try {
      const room = h.service.createRoom("t", MINA);
      (h.service as unknown as { geo: unknown }).geo = {
        build: async () => ({ ok: false, error: { code: "geometry_timeout", message: "Geometry took longer than 15 s and was stopped.", stepLabel: null, partId: null } }),
      };
      const err = await h.service.commitDirect(room.room.id, { author: MINA, baseRevisionId: room.current.id, operations: [part()] }).catch((e) => e);
      expect(err).toBeInstanceOf(ServiceError);
      expect(err.code).toBe("geometry_timeout");
      expect(err.action).toMatch(/unchanged/);
      expect(h.service.state(room.room.id).history).toHaveLength(1);
    } finally {
      await h.close();
      tmp.cleanup();
    }
  });
});
describe("AI boundary", () => {
  const failing = (e: unknown, configured = true): AiProvider => ({
    status: () => ({ configured, provider: "meta", model: "m", reason: configured ? null : "META_API_KEY is not set on the server." }),
    plan: async () => {
      throw e;
    },
  });
  async function propose(ai: AiProvider) {
    const tmp = tempDir();
    const h = makeService(tmp.dir, ai);
    try {
      const room = h.service.createRoom("t", MINA);
      return await h.service
        .proposeFromPrompt(room.room.id, { author: MINA, prompt: "make it bigger", baseRevisionId: room.current.id, selectedPartId: null, socketId: null })
        .catch((e) => e);
    } finally {
      await h.close();
      tmp.cleanup();
    }
  }
  afterEach(() => undefined);
  it("a provider crash with raw text becomes a generic ai_failed with an action and no raw text", async () => {
    const err = await propose(failing(new Error("sk-secret upstream said: <html>502 Bad Gateway</html>")));
    expect(err).toBeInstanceOf(ServiceError);
    expect(err.code).toBe("ai_failed");
    expect(err.status).toBe(502);
    expect(err.action).toBeTruthy();
    expect(JSON.stringify({ m: err.message, a: err.action, e: err.extra })).not.toMatch(/secret|html|Bad Gateway/);
  });
  it("every AiError code maps to a status and a recovery action", async () => {
    for (const [code, status] of [["ai_unavailable", 503], ["ai_busy", 503], ["ai_failed", 502], ["ai_invalid", 422]] as const) {
      const err = await propose(failing(new AiError(code, "safe message")));
      expect(err.code).toBe(code);
      expect(err.status).toBe(status);
      expect(err.action).toBeTruthy();
    }
  });
  it("an unconfigured provider reports ai_unavailable with the reason before planning", async () => {
    const err = await propose(failing(new Error("must not be called"), false));
    expect(err.code).toBe("ai_unavailable");
    expect(err.message).toBe("META_API_KEY is not set on the server.");
    expect(err.action).toBeTruthy();
  });
});
