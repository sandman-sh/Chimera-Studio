// Meta Model API provider (Muse Spark 1.3) over the OpenAI-compatible Chat Completions endpoint.
// response_format json_schema constrains decoding to the propose_edit schema; zod still validates the result.
// Docs: https://dev.meta.ai/docs/structured-output, https://dev.meta.ai/docs/protocols/chat-completions
import type { AiStatus } from "../../shared/api.ts";
import type { AiPlan } from "../../shared/operations.ts";
import { log } from "../log.ts";
import { SCHEMA_NAME, SYSTEM_PROMPT, responseSchema, userMessage } from "./prompt.ts";
import { AiError, type AiProvider, type PlanInput, type PlanValidator } from "./provider.ts";

export type MetaConfig = {
  apiKey: string | undefined;
  baseUrl: string;
  model: string;
  reasoningEffort: string;
  timeoutMs: number;
};

export function metaConfigFromEnv(env = process.env): MetaConfig {
  return {
    apiKey: env.META_API_KEY?.trim() || undefined,
    baseUrl: (env.META_BASE_URL || "https://api.meta.ai/v1").replace(/\/+$/, ""),
    model: env.META_MODEL || "muse-spark-1.3",
    reasoningEffort: env.META_REASONING_EFFORT || "medium",
    timeoutMs: Number(env.AI_TIMEOUT_MS ?? 60_000),
  };
}

type Message = { role: "developer" | "user" | "assistant"; content: string };
type Completion = {
  choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[];
};

export class MetaProvider implements AiProvider {
  private readonly cfg: MetaConfig;
  constructor(cfg: MetaConfig) {
    this.cfg = cfg;
  }

  status(): AiStatus {
    return this.cfg.apiKey
      ? { configured: true, provider: "meta", model: this.cfg.model, reason: null }
      : { configured: false, provider: "meta", model: this.cfg.model, reason: "META_API_KEY is not set on the server." };
  }

  async plan(input: PlanInput, validate: PlanValidator): Promise<AiPlan> {
    if (!this.cfg.apiKey) throw new AiError("ai_unavailable", this.status().reason!);
    const messages: Message[] = [
      { role: "developer", content: SYSTEM_PROMPT },
      { role: "user", content: userMessage(input) },
    ];
    for (let attempt = 0; attempt < 2; attempt++) {
      const content = await this.call(messages, input.requestId);
      let raw: unknown;
      try {
        raw = JSON.parse(content);
      } catch {
        log.warn("ai returned non-JSON content", { requestId: input.requestId, attempt });
        raw = null;
      }
      const checked = raw === null ? { error: "response was not valid JSON" } : validate(raw);
      if ("plan" in checked) return checked.plan;
      log.warn("ai plan rejected by validation", { requestId: input.requestId, attempt, error: checked.error });
      messages.push({ role: "assistant", content });
      messages.push({
        role: "user",
        content: `Rejected: ${checked.error}. Return a corrected ${SCHEMA_NAME} object using only IDs from the scene.`,
      });
    }
    throw new AiError("ai_invalid", "The AI proposed an edit that failed validation twice.");
  }

  private async call(messages: Message[], requestId: string): Promise<string> {
    const body = {
      model: this.cfg.model,
      messages,
      reasoning_effort: this.cfg.reasoningEffort,
      max_completion_tokens: 4096,
      response_format: {
        type: "json_schema",
        json_schema: { name: SCHEMA_NAME, schema: responseSchema() },
      },
    };
    const t0 = Date.now();
    let res: Response;
    try {
      res = await fetch(`${this.cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.cfg.apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      });
    } catch (e) {
      const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      log.error("ai request failed", { requestId, error: String(e), timeout });
      throw new AiError("ai_failed", timeout ? "The AI took too long to answer." : "The AI provider could not be reached.");
    }
    const text = await res.text();
    log.info("ai response", { requestId, status: res.status, ms: Date.now() - t0, model: this.cfg.model });
    if (!res.ok) {
      log.error("ai provider error", { requestId, status: res.status });
      if (res.status === 401 || res.status === 403) {
        throw new AiError("ai_unavailable", "The AI provider rejected the server's credentials. Check META_API_KEY.");
      }
      if (res.status === 429) throw new AiError("ai_busy", "The AI provider is busy right now.");
      if (res.status === 504) throw new AiError("ai_failed", "The AI took too long to answer.");
      throw new AiError("ai_failed", "The AI provider returned an error.");
    }
    let json: Completion;
    try {
      json = JSON.parse(text) as Completion;
    } catch {
      log.error("ai provider returned non-JSON", { requestId });
      throw new AiError("ai_failed", "The AI provider returned an unreadable response.");
    }
    const choice = json.choices?.[0];
    if (choice?.message?.refusal) {
      log.warn("ai refused", { requestId, refusal: choice.message.refusal.slice(0, 300) });
      throw new AiError("ai_invalid", "The AI declined this request. Rephrase it as a modeling edit.");
    }
    const content = choice?.message?.content;
    if (!content) {
      log.warn("ai returned empty content", { requestId, finish: choice?.finish_reason });
      throw new AiError("ai_invalid", "The AI did not return an edit.");
    }
    return content;
  }
}
