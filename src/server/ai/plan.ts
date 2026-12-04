import { OperationError, applyOperations } from "../../shared/apply.ts";
import { AiPlanSchema, formatZodError } from "../../shared/operations.ts";
import type { Scene } from "../../shared/scene.ts";
import type { PlanValidator } from "./provider.ts";

/** Schema + semantic validation of AI output against the base scene. Nothing reaches Forma without passing this. */
export function planValidator(scene: Scene): PlanValidator {
  return (raw) => {
    const parsed = AiPlanSchema.safeParse(raw);
    if (!parsed.success) return { error: formatZodError(parsed.error) };
    const plan = parsed.data;
    if (plan.kind === "clarify") {
      if (!plan.question || !plan.question.trim()) return { error: "kind clarify requires a question" };
      return { plan: { ...plan, operations: [] } };
    }
    if (plan.operations.length === 0) return { error: "kind proposal requires at least one operation" };
    try {
      applyOperations(scene, plan.operations);
    } catch (e) {
      if (e instanceof OperationError) return { error: `operation ${e.index + 1} (${e.opType}): ${e.message}` };
      throw e;
    }
    return { plan: { ...plan, question: null } };
  };
}
