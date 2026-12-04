// Wire types shared by the server and the browser.
import type { FitReport, FitStatus } from "./fit.ts";
import type { Operation } from "./operations.ts";
import type { BBox, Scene } from "./scene.ts";

export type Author = { id: string; name: string };
export type RevisionKind = "initial" | "edit" | "direct" | "example" | "undo" | "fit";

export type PartStatsDTO = {
  partId: string;
  volume: number;
  bbox: BBox;
  watertight: boolean;
  nonManifoldEdges: number;
  triangles: number;
};

export type RevisionSummary = {
  id: string;
  number: number;
  parentId: string | null;
  kind: RevisionKind;
  author: Author;
  summary: string;
  changes: string[];
  fitStatus: FitStatus;
  createdAt: string;
};

export type RevisionDTO = RevisionSummary & {
  operations: Operation[];
  scene: Scene;
  fit: FitReport | null;
  parts: PartStatsDTO[];
  glbUrl: string | null;
};

export type ProposalDTO = {
  id: string;
  baseRevisionId: string;
  author: Author;
  prompt: string;
  source: "ai" | "fit" | "manual";
  summary: string;
  changes: string[];
  operations: Operation[];
  scene: Scene;
  fit: FitReport | null;
  fitStatus: FitStatus;
  parts: PartStatsDTO[];
  touched: { parts: string[]; removed: string[]; references: string[] };
  glbUrl: string | null;
  status: "ready" | "applied" | "discarded" | "stale";
};

export type AiStatus = {
  configured: boolean;
  provider: string;
  model: string | null;
  /** Plain explanation when not configured, e.g. "OPENROUTER_API_KEY is not set on the server." */
  reason: string | null;
};

export type RoomState = {
  room: { id: string; name: string; createdAt: string };
  current: RevisionDTO;
  history: RevisionSummary[];
  ai: AiStatus;
};

export type ProposeResponse =
  | { kind: "proposal"; proposal: ProposalDTO }
  | { kind: "clarify"; question: string; summary: string };

export type ErrorCode =
  | "bad_request"
  | "not_found"
  | "stale_base"
  | "invalid_operation"
  | "geometry_failed"
  | "geometry_timeout"
  | "geometry_too_large"
  | "ai_unavailable"
  | "ai_failed"
  | "ai_busy"
  | "ai_invalid"
  | "nothing_to_undo"
  | "proposal_closed"
  | "internal";

export type ApiErrorBody = {
  error: {
    code: ErrorCode;
    message: string;
    /** What the user can do next, in plain language. */
    action?: string;
    stepLabel?: string | null;
    partId?: string | null;
    operationIndex?: number;
    currentRevisionId?: string;
  };
};

export type ProposalStage = "planning" | "building" | "checking" | "done" | "failed";

export type RevisionNotice = {
  roomId: string;
  revision: RevisionSummary;
  glbUrl: string | null;
  sceneSummary: { parts: number; references: number };
};

export type PresenceEntry = {
  clientId: string;
  name: string;
  color: string;
  selectedPartId: string | null;
  lastAction: string | null;
};

export const PRESENCE_COLORS = ["#B59AF5", "#82C9A0", "#F2C26B", "#7FB8F0", "#F09AC8", "#9AD8D8"];

export function displayNameOk(name: string): boolean {
  return /^[\p{L}\p{N} _\-.']{1,32}$/u.test(name.trim()) && name.trim().length > 0;
}
