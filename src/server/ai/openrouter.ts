// OpenRouter Chat Completions provider. The free router selects an available model
// that supports structured output; the application still validates every plan.
import type { AiStatus } from "../../shared/api.ts";
import type { AiPlan } from "../../shared/operations.ts";
import { log } from "../log.ts";
import { SCHEMA_NAME, SYSTEM_PROMPT, responseSchema, userMessage } from "./prompt.ts";
import { AiError, type AiProvider, type PlanInput, type PlanValidator } from "./provider.ts";

export type OpenRouterConfig = {
  apiKey: string | undefined;
  baseUrl: string;
  model: string;
  timeoutMs: number;
};

export function openRouterConfigFromEnv(env = process.env): OpenRouterConfig {
  return {
    apiKey: env.OPENROUTER_API_KEY?.trim() || undefined,
    baseUrl: (env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/+$/, ""),
    model: env.OPENROUTER_MODEL?.trim() || "openrouter/free",
    timeoutMs: Number(env.AI_TIMEOUT_MS ?? 60_000),
  };
}

type Message = { role: "system" | "user" | "assistant"; content: string };
type Completion = {
  choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[];
};

export class OpenRouterProvider implements AiProvider {
  private readonly cfg: OpenRouterConfig;
  constructor(cfg: OpenRouterConfig) {
    this.cfg = cfg;
  }

  status(): AiStatus {
    return this.cfg.apiKey
      ? { configured: true, provider: "openrouter", model: this.cfg.model, reason: null }
      : { configured: false, provider: "openrouter", model: this.cfg.model, reason: "OPENROUTER_API_KEY is not set on the server." };
  }

  async plan(input: PlanInput, validate: PlanValidator): Promise<AiPlan> {
    if (!this.cfg.apiKey) throw new AiError("ai_unavailable", this.status().reason!);
    const messages: Message[] = [
      { role: "system", content: SYSTEM_PROMPT },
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
      max_completion_tokens: 4096,
      response_format: {
        type: "json_schema",
        json_schema: { name: SCHEMA_NAME, schema: responseSchema() },
      },
      provider: { require_parameters: true },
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
    const responseText = await res.text();
    log.info("ai response", { requestId, status: res.status, ms: Date.now() - t0, model: this.cfg.model });
    if (!res.ok) {
      log.error("ai provider error", { requestId, status: res.status });
      if (res.status === 401 || res.status === 403) {
        throw new AiError("ai_unavailable", "OpenRouter rejected the server's credentials. Check OPENROUTER_API_KEY.");
      }
      if (res.status === 429) throw new AiError("ai_busy", "The AI provider is busy right now.");
      if (res.status === 504) throw new AiError("ai_failed", "The AI took too long to answer.");
      throw new AiError("ai_failed", "The AI provider returned an error.");
    }
    let json: Completion;
    try {
      json = JSON.parse(responseText) as Completion;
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
