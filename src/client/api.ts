import type {
  ApiErrorBody,
  Author,
  ErrorCode,
  ProposalDTO,
  ProposeResponse,
  RevisionDTO,
  RoomState,
  AiStatus,
} from "../shared/api.ts";
import type { Operation } from "../shared/operations.ts";

export class ApiError extends Error {
  readonly code: ErrorCode | "network";
  readonly status: number;
  readonly action?: string;
  readonly stepLabel?: string | null;
  readonly partId?: string | null;
  readonly operationIndex?: number;
  readonly currentRevisionId?: string;
  constructor(status: number, body: ApiErrorBody["error"] | { code: "network"; message: string; action?: string }) {
    super(body.message);
    this.status = status;
    this.code = body.code;
    this.action = body.action;
    if ("stepLabel" in body) this.stepLabel = body.stepLabel;
    if ("partId" in body) this.partId = body.partId;
    if ("operationIndex" in body) this.operationIndex = body.operationIndex;
    if ("currentRevisionId" in body) this.currentRevisionId = body.currentRevisionId;
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, { code: "network", message: "The server could not be reached.", action: "Check your connection; the app reconnects automatically." });
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // fall through
  }
  if (!res.ok) {
    const err = (json as ApiErrorBody | null)?.error ?? { code: "internal" as const, message: `Request failed (${res.status}).` };
    throw new ApiError(res.status, err);
  }
  return json as T;
}

export const api = {
  health: () => request<{ ok: boolean; ai: AiStatus }>("GET", "/api/health"),
  createRoom: (author: Author, name?: string) => request<RoomState>("POST", "/api/rooms", { author, name }),
  room: (roomId: string) => request<RoomState>("GET", `/api/rooms/${roomId}`),
  rename: (roomId: string, name: string) => request<{ ok: true }>("PATCH", `/api/rooms/${roomId}`, { name }),
  revision: (roomId: string, revId: string) => request<RevisionDTO>("GET", `/api/rooms/${roomId}/revisions/${revId}`),
  propose: (roomId: string, b: { author: Author; prompt: string; conversation: { role: "user" | "assistant"; content: string }[]; baseRevisionId: string; selectedPartId: string | null; socketId: string | null }) =>
    request<ProposeResponse>("POST", `/api/rooms/${roomId}/proposals`, b),
  proposeOps: (
    roomId: string,
    b: { author: Author; baseRevisionId: string; operations: Operation[]; summary: string | null; source: "fit" | "manual"; socketId: string | null },
  ) => request<{ kind: "proposal"; proposal: ProposalDTO }>("POST", `/api/rooms/${roomId}/proposals/operations`, b),
  apply: (proposalId: string, author: Author) => request<RevisionDTO>("POST", `/api/proposals/${proposalId}/apply`, { author }),
  discard: (proposalId: string) => request<{ ok: true }>("POST", `/api/proposals/${proposalId}/discard`, {}),
  regenerate: (proposalId: string, author: Author, socketId: string | null) =>
    request<ProposeResponse>("POST", `/api/proposals/${proposalId}/regenerate`, { author, socketId }),
  edit: (roomId: string, b: { author: Author; baseRevisionId: string; operations: Operation[]; summary?: string; socketId: string | null }) =>
    request<RevisionDTO>("POST", `/api/rooms/${roomId}/edits`, b),
  example: (roomId: string, b: { author: Author; baseRevisionId: string; example?: "usb-hub" | "dev-board" | "shelf-bracket" }) => request<RevisionDTO>("POST", `/api/rooms/${roomId}/example`, b),
  undo: (roomId: string, b: { author: Author; baseRevisionId: string }) => request<RevisionDTO>("POST", `/api/rooms/${roomId}/undo`, b),
  exportUrl: (roomId: string, revId: string, format: "stl" | "3mf" | "glb") =>
    `/api/rooms/${roomId}/revisions/${revId}/export?format=${format}`,
};
