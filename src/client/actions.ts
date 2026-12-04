// User actions. Every edit sends the base revision; the server decides whether it commits.
import { io, type Socket } from "socket.io-client";
import type { PresenceEntry, ProposalStage, ProposeResponse, RevisionDTO, RevisionNotice } from "../shared/api.ts";
import type { Operation } from "../shared/operations.ts";
import { findPart, findReference } from "../shared/scene.ts";
import { ApiError, api } from "./api.ts";
import { addChat, dismissNotice, flash, get, notify, requestCamera, set } from "./store.ts";

let socket: Socket | null = null;

export function socketIdOrNull() {
  return socket?.id ?? null;
}

// ---------- room lifecycle ----------

export async function openRoom(roomId: string) {
  set({ connection: "connecting" });
  const state = await api.room(roomId);
  set({
    room: { id: state.room.id, name: state.room.name },
    current: state.current,
    history: state.history,
    ai: state.ai,
    emptyDismissed: false,
  });
  connectSocket(roomId);
  requestCamera("fit");
}

function connectSocket(roomId: string) {
  socket?.disconnect();
  const s = io({ transports: ["websocket", "polling"], reconnectionDelay: 500, reconnectionDelayMax: 4000 });
  socket = s;
  let everConnected = false;

  s.on("connect", async () => {
    const reconnect = everConnected;
    everConnected = true;
    set({ syncing: reconnect, connection: reconnect ? "reconnecting" : "connecting" });
    const me = get().me;
    const ack = await s.emitWithAck("room:join", { roomId, clientId: me.id, name: me.name }).catch(() => null);
    if (!ack?.ok) {
      set({ connection: "offline" });
      notify("error", "Could not join the room.", "Reload the page.");
      return;
    }
    s.emit("presence:select", { partId: get().selectedPartId });
    if (reconnect || ack.currentRevisionId !== get().current?.id) {
      try {
        await refreshRoom();
      } catch {
        // Stay blocked: editing on an unverified base would only produce stale_base errors.
        set({ connection: "offline", syncing: true });
        notify("error", "Could not load the newest revision.", "Reload the page.");
        return;
      }
    }
    set({ connection: "online", syncing: false, socketId: ack.socketId });
  });
  s.on("disconnect", () => set({ connection: "reconnecting", syncing: true }));
  s.io.on("reconnect_failed", () => set({ connection: "offline" }));
  s.on("presence", (list: PresenceEntry[]) => set({ presence: list }));
  s.on("revision:new", (n: RevisionNotice) => void onRevisionNotice(n));
  s.on("room:renamed", (r: { name: string }) => set((st) => ({ room: st.room ? { ...st.room, name: r.name } : st.room })));
  s.on("proposal:stage", (p: { stage: ProposalStage }) => {
    if (get().busy === "prompt" || get().busy === "edit") set({ stage: p.stage });
  });
}

export async function refreshRoom() {
  const room = get().room;
  if (!room) return;
  const state = await api.room(room.id);
  adoptRevision(state.current, false);
  set({ history: state.history, ai: state.ai, room: { id: state.room.id, name: state.room.name } });
}

async function onRevisionNotice(n: RevisionNotice) {
  const st = get();
  if (!st.room || n.roomId !== st.room.id) return;
  if (st.history.some((h) => h.id === n.revision.id) && st.current?.id === n.revision.id) return;
  // My own apply/edit/undo: the HTTP response adopts the revision, so skip the echo to avoid a stale flash.
  if (n.revision.author.id === st.me.id && st.busy !== null) return;
  const rev = await api.revision(n.roomId, n.revision.id);
  if ((get().current?.number ?? 0) > rev.number) return; // an even newer revision already arrived
  const fromTeammate = n.revision.author.id !== get().me.id;
  adoptRevision(rev, fromTeammate);
}

/** Make `rev` the current revision: keep selection when the part still exists, flag stale previews. */
export function adoptRevision(rev: RevisionDTO, fromTeammate: boolean) {
  set((s) => {
    const history = s.history.some((h) => h.id === rev.id)
      ? s.history
      : [revSummary(rev), ...s.history].sort((a, b) => b.number - a.number);
    const keepPart = s.selectedPartId && findPart(rev.scene, s.selectedPartId) ? s.selectedPartId : null;
    const keepRef = s.selectedRefId && findReference(rev.scene, s.selectedRefId) ? s.selectedRefId : null;
    const stale = s.preview && s.preview.baseRevisionId !== rev.id ? revSummary(rev) : s.previewStaleBy;
    return {
      current: rev,
      history,
      selectedPartId: keepPart,
      selectedRefId: keepRef,
      previewStaleBy: s.preview ? stale : null,
      teammate: fromTeammate ? { name: rev.author.name, number: rev.number, summary: rev.summary } : s.teammate,
      compare: s.compare && s.compare.id === rev.id ? null : s.compare,
    };
  });
  for (const n of get().notices) if (n.revision !== undefined && n.revision < rev.number && !n.leaving) dismissNotice(n.id);
  if (fromTeammate) {
    flash("teammate");
    setTimeout(() => {
      if (get().teammate?.number === rev.number) set({ teammate: null });
    }, 8000);
  }
}

function revSummary(r: RevisionDTO) {
  const { id, number, parentId, kind, author, summary, changes, fitStatus, createdAt } = r;
  return { id, number, parentId, kind, author, summary, changes, fitStatus, createdAt };
}

export function select(partId: string | null, refId: string | null = null) {
  set({ selectedPartId: partId, selectedRefId: partId ? null : refId, drawer: get().drawer });
  socket?.emit("presence:select", { partId });
}

export async function renameRoom(name: string) {
  const room = get().room;
  if (!room || !name.trim() || name.trim() === room.name) return;
  set({ room: { ...room, name: name.trim() } });
  try {
    await api.rename(room.id, name.trim());
  } catch (e) {
    set((s) => ({ room: s.room && s.room.id === room.id ? { ...s.room, name: room.name } : s.room }));
    handleError(e);
  }
}

// ---------- prompt → preview → apply ----------

export async function submitPrompt(prompt: string) {
  const st = get();
  if (!st.room || !st.current) return;
  addChat("user", prompt);
  set({ busy: "prompt", stage: "planning", promptError: null, clarify: null });
  try {
    const conversation = st.chat
      .filter((m) => m.kind !== "welcome")
      .slice(-10)
      // The server accepts prompts up to 1200 characters but history turns up to 600; longer turns are cut, not rejected.
      .map((m) => ({ role: m.role === "user" ? ("user" as const) : ("assistant" as const), content: m.text.slice(0, 600) }));
    const res = await api.propose(st.room.id, {
      author: st.me,
      prompt,
      conversation,
      baseRevisionId: st.current.id,
      selectedPartId: st.selectedPartId,
      socketId: socketIdOrNull(),
    });
    takeProposal(res);
  } catch (e) {
    handlePromptError(e);
  } finally {
    set({ busy: null, stage: null });
  }
}

export async function proposeOperations(operations: Operation[], summary: string | null, source: "fit" | "manual" = "fit") {
  const st = get();
  if (!st.room || !st.current) return;
  set({ busy: "prompt", stage: "building", promptError: null, clarify: null });
  try {
    const res = await api.proposeOps(st.room.id, {
      author: st.me,
      baseRevisionId: st.current.id,
      operations,
      summary,
      source,
      socketId: socketIdOrNull(),
    });
    takeProposal(res);
  } catch (e) {
    handlePromptError(e);
  } finally {
    set({ busy: null, stage: null });
  }
}

function takeProposal(res: ProposeResponse) {
  set({ promptDraft: "" });
  if (res.kind === "clarify") {
    addChat("siro", res.question, "question");
    set({ clarify: res.question });
    return;
  }
  addChat("siro", `I shaped a preview: ${res.proposal.summary} Review the geometry and Fit Lab, then Apply it when it feels right.`, "proposal");
  set({ preview: res.proposal, previewStaleBy: null, compare: null, siroOpen: true });
  const first = res.proposal.touched.parts[0];
  if (first) {
    const stats = res.proposal.parts.find((p) => p.partId === first);
    if (stats && res.proposal.touched.parts.length <= 2) requestCamera("focus", grow(stats.bbox, 20));
  }
  if (res.proposal.touched.parts.length > 2) requestCamera("fit");
}

export async function applyPreview() {
  const st = get();
  if (!st.preview) return;
  set({ busy: "apply" });
  try {
    const rev = await api.apply(st.preview.id, st.me);
    set({ preview: null, previewStaleBy: null, siroOpen: false });
    adoptRevision(rev, false);
    flash("mine");
    notify("ok", `It's alive! Applied r${rev.number}: ${rev.summary}`, undefined, rev.number);
  } catch (e) {
    if (e instanceof ApiError && e.code === "stale_base") {
      await refreshRoom();
      const cur = get().current;
      set({ previewStaleBy: cur ? revSummary(cur) : null });
      notify("warn", e.message, "Regenerate the preview against the newest model.");
    } else handleError(e);
  } finally {
    set({ busy: null });
  }
}

export async function discardPreview() {
  const p = get().preview;
  set({ preview: null, previewStaleBy: null });
  if (p) await api.discard(p.id).catch(() => undefined);
}

export async function regeneratePreview() {
  const st = get();
  if (!st.preview) return;
  const old = st.preview;
  set({ busy: "prompt", stage: old.source === "ai" ? "planning" : "building", promptError: null, clarify: null });
  try {
    if (st.syncing) await refreshRoom();
    const res = await api.regenerate(old.id, st.me, socketIdOrNull());
    set({ preview: null });
    takeProposal(res);
  } catch (e) {
    handlePromptError(e);
  } finally {
    set({ busy: null, stage: null });
  }
}

// ---------- direct edits ----------

export async function commitEdit(operations: Operation[], summary?: string): Promise<boolean> {
  const st = get();
  if (!st.room || !st.current) return false;
  set({ busy: "edit", stage: "building" });
  try {
    const rev = await api.edit(st.room.id, { author: st.me, baseRevisionId: st.current.id, operations, summary, socketId: socketIdOrNull() });
    adoptRevision(rev, false);
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.code === "stale_base") {
      await refreshRoom();
      notify("warn", e.message, "The inspector now shows the newest values. Make the change again if it is still needed.");
    } else handleError(e);
    return false;
  } finally {
    set({ busy: null, stage: null });
  }
}

export async function loadExample(example: "usb-hub" | "dev-board" | "shelf-bracket" = "usb-hub") {
  const st = get();
  if (!st.room || !st.current) return;
  set({ busy: "example" });
  try {
    const rev = await api.example(st.room.id, { author: st.me, baseRevisionId: st.current.id, example });
    adoptRevision(rev, false);
    requestCamera("fit");
  } catch (e) {
    handleError(e);
  } finally {
    set({ busy: null });
  }
}

export async function undo() {
  const st = get();
  if (!st.room || !st.current) return;
  set({ busy: "undo" });
  try {
    const rev = await api.undo(st.room.id, { author: st.me, baseRevisionId: st.current.id });
    adoptRevision(rev, false);
    notify("ok", `r${rev.number}: ${rev.summary}`, undefined, rev.number);
  } catch (e) {
    if (e instanceof ApiError && e.code === "stale_base") await refreshRoom();
    handleError(e);
  } finally {
    set({ busy: null });
  }
}

export async function compareWith(revId: string | null) {
  const room = get().room;
  if (!room || !revId) {
    set({ compare: null });
    return;
  }
  try {
    const rev = await api.revision(room.id, revId);
    set({ compare: rev });
  } catch (e) {
    handleError(e);
  }
}

// ---------- errors ----------

function handlePromptError(e: unknown) {
  if (e instanceof ApiError) {
    if (e.code === "stale_base") void refreshRoom();
    if (e.code === "ai_unavailable") void api.health().then((h) => set({ ai: h.ai })).catch(() => undefined);
    addChat("siro", `${e.message}${e.action ? ` ${e.action}` : ""}`, "error");
    set({ promptError: { message: e.message, action: e.action, stepLabel: e.stepLabel } });
  } else {
    addChat("siro", "Something disturbed the workshop. Try that request again.", "error");
    set({ promptError: { message: "Something went wrong.", action: "Try again." } });
  }
}

export function handleError(e: unknown) {
  if (e instanceof ApiError) notify(e.code === "stale_base" ? "warn" : "error", e.message, e.action);
  else notify("error", "Something went wrong.", "Try again.");
}

function grow(b: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }, by: number) {
  return {
    min: { x: b.min.x - by, y: b.min.y - by, z: b.min.z - by },
    max: { x: b.max.x + by, y: b.max.y + by, z: b.max.z + by },
  };
}
