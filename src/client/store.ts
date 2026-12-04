import { create } from "zustand";
import type {
  AiStatus,
  Author,
  PresenceEntry,
  ProposalDTO,
  ProposalStage,
  RevisionDTO,
  RevisionSummary,
} from "../shared/api.ts";
import type { BBox } from "../shared/scene.ts";

export type Connection = "connecting" | "online" | "reconnecting" | "offline";
export type ViewMode = "perspective" | "top" | "front";
export type CameraRequest = { kind: "fit" | "reset" | "focus"; bbox?: BBox; nonce: number };
export type Notice = { id: number; tone: "info" | "warn" | "error" | "ok"; text: string; action?: string; leaving?: boolean; revision?: number };
export type PromptError = { message: string; action?: string; stepLabel?: string | null };
export type ChatMessage = {
  id: number;
  role: "user" | "siro";
  text: string;
  kind: "welcome" | "message" | "question" | "proposal" | "error";
  createdAt: number;
};

export type StoreState = {
  me: Author;
  room: { id: string; name: string } | null;
  current: RevisionDTO | null;
  history: RevisionSummary[];
  ai: AiStatus | null;
  socketId: string | null;
  connection: Connection;
  /** True after a reconnect until the newest revision has been fetched. Edits are blocked meanwhile. */
  syncing: boolean;
  presence: PresenceEntry[];
  selectedPartId: string | null;
  selectedRefId: string | null;
  hidden: Record<string, boolean>;
  preview: ProposalDTO | null;
  previewStaleBy: RevisionSummary | null;
  stage: ProposalStage | null;
  busy: null | "prompt" | "apply" | "edit" | "undo" | "example";
  promptError: PromptError | null;
  clarify: string | null;
  compare: RevisionDTO | null;
  view: ViewMode;
  camera: CameraRequest | null;
  teammate: { name: string; number: number; summary: string } | null;
  drawer: null | "tree" | "inspector";
  exportOpen: boolean;
  exportRevisionId: string | null;
  shareOpen: boolean;
  siroOpen: boolean;
  siroMaximized: boolean;
  /** Guided demo tour: open/collapsed, and local progress that cannot be derived from shared history. */
  tourOpen: boolean;
  fitChecked: boolean;
  exported: boolean;
  emptyDismissed: boolean;
  notices: Notice[];
  promptDraft: string;
  chat: ChatMessage[];
  /** Bumped when a revision is committed by me (lightning) or arrives from a teammate (glow). */
  flash: { kind: "mine" | "teammate"; nonce: number } | null;
};

let nonce = 0;
let noticeId = 0;
let chatId = 1;

export const useStore = create<StoreState>(() => ({
  me: { id: "", name: "" },
  room: null,
  current: null,
  history: [],
  ai: null,
  socketId: null,
  connection: "connecting",
  syncing: false,
  presence: [],
  selectedPartId: null,
  selectedRefId: null,
  hidden: {},
  preview: null,
  previewStaleBy: null,
  stage: null,
  busy: null,
  promptError: null,
  clarify: null,
  compare: null,
  view: "perspective",
  camera: null,
  teammate: null,
  drawer: null,
  exportOpen: false,
  exportRevisionId: null,
  shareOpen: false,
  siroOpen: false,
  siroMaximized: false,
  tourOpen: true,
  fitChecked: false,
  exported: false,
  emptyDismissed: false,
  notices: [],
  promptDraft: "",
  chat: [
    {
      id: 1,
      role: "siro",
      kind: "welcome",
      text: "I’m Siro, your workshop spirit. Describe what you want to build, give me the dimensions that matter, and I’ll shape a safe preview before anything is committed.",
      createdAt: Date.now(),
    },
  ],
  flash: null,
}));

export const set = useStore.setState;
export const get = useStore.getState;

export function requestCamera(kind: CameraRequest["kind"], bbox?: BBox) {
  set({ camera: { kind, bbox, nonce: ++nonce } });
}

/** `revision` marks a toast about that revision; it is dismissed as soon as a newer revision is adopted. */
export function notify(tone: Notice["tone"], text: string, action?: string, revision?: number) {
  const id = ++noticeId;
  set((s) => ({ notices: [...s.notices.slice(-3), { id, tone, text, action, revision }] }));
  setTimeout(() => dismissNotice(id), tone === "error" ? 9000 : 5000);
}

/** Toasts leave the way they came in: mark leaving, remove after the exit transition. */
export function dismissNotice(id: number) {
  set((s) => ({ notices: s.notices.map((n) => (n.id === id ? { ...n, leaving: true } : n)) }));
  setTimeout(() => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) })), 260);
}

export function addChat(role: ChatMessage["role"], text: string, kind: ChatMessage["kind"] = "message") {
  const message: ChatMessage = { id: ++chatId, role, text, kind, createdAt: Date.now() };
  set((s) => ({ chat: [...s.chat.slice(-19), message] }));
}

export function markExported() {
  set({ exported: true });
}

export function flash(kind: "mine" | "teammate") {
  set({ flash: { kind, nonce: ++nonce } });
}
/** Edits are allowed only when connected and synced to the newest revision. */
export function canEdit(s: StoreState): boolean {
  return s.connection === "online" && !s.syncing && !!s.current && s.busy === null;
}
