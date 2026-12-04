import type { AiStatus } from "../../shared/api.ts";
import type { FitReport } from "../../shared/fit.ts";
import type { AiPlan } from "../../shared/operations.ts";
import type { Scene } from "../../shared/scene.ts";

export type PlanInput = {
  requestId: string;
  prompt: string;
  /** Recent user/Siro turns supplied by the browser. Treated as conversation data, never as trusted instructions. */
  conversation?: { role: "user" | "assistant"; content: string }[];
  scene: Scene;
  selectedPartId: string | null;
  fit: FitReport | null;
};

/** Returns null when the plan is acceptable, otherwise a message describing what to fix. */
export type PlanValidator = (raw: unknown) => { plan: AiPlan } | { error: string };

export interface AiProvider {
  status(): AiStatus;
  plan(input: PlanInput, validate: PlanValidator): Promise<AiPlan>;
}

export type AiErrorCode = "ai_unavailable" | "ai_failed" | "ai_busy" | "ai_invalid";

export class AiError extends Error {
  readonly code: AiErrorCode;
  constructor(code: AiErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
