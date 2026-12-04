// Meta Model API provider contract with a mocked HTTP endpoint: json_schema structured output, repair turn, errors.
import { afterEach, describe, expect, it, vi } from "vitest";
import { MetaProvider } from "../../src/server/ai/meta.ts";
import { planValidator } from "../../src/server/ai/plan.ts";
import { SCHEMA_NAME } from "../../src/server/ai/prompt.ts";
import { demoMountScene, partByName } from "../helpers.ts";

const scene = demoMountScene();
const wall = partByName(scene, "Right wall");
const input = { requestId: "t1", prompt: "Move this wall inward by 4 mm.", scene, selectedPartId: wall.id, fit: null };
const provider = new MetaProvider({ apiKey: "test-key", baseUrl: "https://ai.test/v1", model: "muse-spark-1.3", reasoningEffort: "medium", timeoutMs: 5000 });

function completion(content: unknown) {
  const body = { choices: [{ message: { role: "assistant", content: typeof content === "string" ? content : JSON.stringify(content) }, finish_reason: "stop" }] };
  return new Response(JSON.stringify(body), { status: 200 });
}
const movePlan = (target: string) => ({ kind: "proposal", summary: "Right wall moved 4 mm inward", question: null, operations: [{ type: "move", target, axis: "x", distance: -4 }] });

afterEach(() => vi.unstubAllGlobals());

describe("MetaProvider", () => {
  it("calls chat completions with muse-spark-1.3, bearer auth and a json_schema response_format", async () => {
    const calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
      return completion(movePlan(wall.id));
    });
    const plan = await provider.plan(input, planValidator(scene));
    expect(plan.operations).toHaveLength(1);
    expect(calls[0].url).toBe("https://ai.test/v1/chat/completions");
    expect(calls[0].headers.authorization).toBe("Bearer test-key");
    expect(calls[0].body.model).toBe("muse-spark-1.3");
    const rf = calls[0].body.response_format as { type: string; json_schema: { name: string; schema: { type: string } } };
    expect(rf.type).toBe("json_schema");
    expect(rf.json_schema.name).toBe(SCHEMA_NAME);
    expect(rf.json_schema.schema.type).toBe("object");
    expect(calls[0].body).not.toHaveProperty("temperature");
    const msgs = calls[0].body.messages as { role: string; content: string }[];
    expect(msgs[0].role).toBe("developer");
    const user = JSON.parse(msgs[1].content);
    expect(user.selectedPartId).toBe(wall.id);
    expect(Object.keys(user.supportedActions)).toContain("cut_from_reference");
  });

  it("sends validation errors back once and accepts the corrected plan", async () => {
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return completion(bodies.length === 1 ? movePlan("right_wall") : movePlan(wall.id));
    });
    const plan = await provider.plan(input, planValidator(scene));
    expect(bodies).toHaveLength(2);
    expect(plan.operations[0]).toMatchObject({ target: wall.id });
    const retry = bodies[1].messages;
    expect(retry[2].role).toBe("assistant");
    expect(retry[3].content).toContain("right_wall");
  });

  it("treats non-JSON content as invalid and gives up after the repair turn", async () => {
    vi.stubGlobal("fetch", async () => completion("Sure! Here is your edit."));
    await expect(provider.plan(input, planValidator(scene))).rejects.toMatchObject({ code: "ai_invalid" });
  });

  it("maps auth failures to ai_unavailable without exposing provider text", async () => {
    vi.stubGlobal("fetch", async () => new Response('{"error":{"message":"secret internal detail"}}', { status: 401 }));
    const err = await provider.plan(input, planValidator(scene)).catch((e) => e);
    expect(err.code).toBe("ai_unavailable");
    expect(err.message).toContain("META_API_KEY");
    expect(err.message).not.toContain("secret");
  });

  it("maps rate limits, gateway timeouts and network errors", async () => {
    vi.stubGlobal("fetch", async () => new Response("slow down", { status: 429 }));
    await expect(provider.plan(input, planValidator(scene))).rejects.toMatchObject({ code: "ai_busy" });
    vi.stubGlobal("fetch", async () => new Response("timeout", { status: 504 }));
    await expect(provider.plan(input, planValidator(scene))).rejects.toMatchObject({ code: "ai_failed" });
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    await expect(provider.plan(input, planValidator(scene))).rejects.toMatchObject({ code: "ai_failed" });
  });

  it("reports a missing key as not configured", () => {
    const off = new MetaProvider({ apiKey: undefined, baseUrl: "https://ai.test/v1", model: "muse-spark-1.3", reasoningEffort: "medium", timeoutMs: 1000 });
    expect(off.status()).toEqual({ configured: false, provider: "meta", model: "muse-spark-1.3", reason: "META_API_KEY is not set on the server." });
  });
});
