import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenRouterProvider, openRouterConfigFromEnv } from "../../src/server/ai/openrouter.ts";
import { providerFromEnv } from "../../src/server/index.ts";
import { planValidator } from "../../src/server/ai/plan.ts";
import { demoMountScene, partByName } from "../helpers.ts";

const scene = demoMountScene();
const wall = partByName(scene, "Right wall");
const input = { requestId: "openrouter-1", prompt: "Move this wall inward by 4 mm.", scene, selectedPartId: wall.id, fit: null };
const cfg = { apiKey: "test-key", baseUrl: "https://openrouter.test/api/v1", model: "openrouter/free", timeoutMs: 5000 };
const movePlan = (target: string) => ({ kind: "proposal", summary: "Right wall moved inward", question: null, operations: [{ type: "move", target, axis: "x", distance: -4 }] });
const completion = (content: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }] }), { status: 200 });

afterEach(() => vi.unstubAllGlobals());

describe("OpenRouterProvider", () => {
  it("defaults to the free router and reports a missing key", () => {
    expect(openRouterConfigFromEnv({} as NodeJS.ProcessEnv)).toMatchObject({ model: "openrouter/free", baseUrl: "https://openrouter.ai/api/v1" });
    expect(providerFromEnv({} as NodeJS.ProcessEnv).status()).toEqual({ configured: false, provider: "openrouter", model: "openrouter/free", reason: "OPENROUTER_API_KEY is not set on the server." });
  });

  it("uses server-side bearer auth and requests schema-constrained output", async () => {
    let request: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | undefined;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      request = { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
      return completion(movePlan(wall.id));
    });
    const plan = await new OpenRouterProvider(cfg).plan(input, planValidator(scene));
    expect(plan.operations).toHaveLength(1);
    expect(request?.url).toBe("https://openrouter.test/api/v1/chat/completions");
    expect(request?.headers.authorization).toBe("Bearer test-key");
    expect(request?.body.model).toBe("openrouter/free");
    expect(request?.body.provider).toEqual({ require_parameters: true });
    expect(request?.body.response_format).toMatchObject({ type: "json_schema", json_schema: { name: "propose_edit", schema: { type: "object" } } });
    expect((request?.body.messages as { role: string }[])[0].role).toBe("system");
  });

  it("repairs an invalid plan once and accepts a corrected plan", async () => {
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return completion(bodies.length === 1 ? movePlan("wrong-id") : movePlan(wall.id));
    });
    const plan = await new OpenRouterProvider(cfg).plan(input, planValidator(scene));
    expect(bodies).toHaveLength(2);
    expect(bodies[1].messages[3].content).toContain("wrong-id");
    expect(plan.operations[0]).toMatchObject({ target: wall.id });
  });

  it("keeps provider error details out of user-facing messages", async () => {
    vi.stubGlobal("fetch", async () => new Response('{"error":"secret-provider-detail"}', { status: 401 }));
    const err = await new OpenRouterProvider(cfg).plan(input, planValidator(scene)).catch((e) => e);
    expect(err.code).toBe("ai_unavailable");
    expect(err.message).toContain("OPENROUTER_API_KEY");
    expect(err.message).not.toContain("secret-provider-detail");
  });
});
