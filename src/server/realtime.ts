// Socket.IO: presence, revision notifications and proposal progress. Durable state lives in SQLite;
// presence is memory-only.
import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { z } from "zod";
import { PRESENCE_COLORS, type PresenceEntry, type ProposalStage, type RevisionNotice, displayNameOk } from "../shared/api.ts";
import type { RoomEvents, RoomService } from "./rooms.ts";
import { ROOM_ID } from "./rooms.ts";
import { log } from "./log.ts";

const JoinSchema = z.object({
  roomId: z.string().regex(ROOM_ID),
  clientId: z.string().regex(/^[A-Za-z0-9_-]{6,40}$/),
  name: z.string().refine(displayNameOk, "invalid display name"),
});
const SelectSchema = z.object({ partId: z.string().max(60).nullable() });

export function attachRealtime(httpServer: HttpServer, service: RoomService) {
  const io = new Server(httpServer, { serveClient: false, cors: { origin: false } });
  const presence = new Map<string, Map<string, PresenceEntry>>(); // roomId -> socketId -> entry
  const lastActions = new Map<string, string>(); // `${roomId}|${clientId}` -> description

  const list = (roomId: string) => {
    const entries = [...(presence.get(roomId)?.values() ?? [])];
    // One row per person even if they have two tabs open.
    const byClient = new Map<string, PresenceEntry>();
    for (const e of entries) byClient.set(e.clientId, { ...e, lastAction: lastActions.get(`${roomId}|${e.clientId}`) ?? null });
    return [...byClient.values()];
  };
  const broadcast = (roomId: string) => io.to(roomId).emit("presence", list(roomId));

  io.on("connection", (socket) => {
    let joined: { roomId: string; clientId: string } | null = null;

    socket.on("room:join", (raw: unknown, ack?: (r: unknown) => void) => {
      const parsed = JoinSchema.safeParse(raw);
      if (!parsed.success) return ack?.({ ok: false, error: "invalid join request" });
      const { roomId, clientId, name } = parsed.data;
      let currentRevisionId: string;
      try {
        currentRevisionId = service.state(roomId).current.id;
      } catch {
        return ack?.({ ok: false, error: "room not found" });
      }
      if (joined && joined.roomId !== roomId) {
        presence.get(joined.roomId)?.delete(socket.id);
        void socket.leave(joined.roomId);
        broadcast(joined.roomId);
      }
      joined = { roomId, clientId };
      void socket.join(roomId);
      const members = presence.get(roomId) ?? new Map<string, PresenceEntry>();
      presence.set(roomId, members);
      const existing = [...members.values()].find((m) => m.clientId === clientId);
      const usedColors = new Set([...members.values()].map((m) => m.color));
      const color = existing?.color ?? PRESENCE_COLORS.find((c) => !usedColors.has(c)) ?? PRESENCE_COLORS[members.size % PRESENCE_COLORS.length];
      members.set(socket.id, { clientId, name: name.trim(), color, selectedPartId: null, lastAction: null });
      ack?.({ ok: true, currentRevisionId, socketId: socket.id });
      broadcast(roomId);
    });

    socket.on("presence:select", (raw: unknown) => {
      if (!joined) return;
      const parsed = SelectSchema.safeParse(raw);
      if (!parsed.success) return;
      const entry = presence.get(joined.roomId)?.get(socket.id);
      if (!entry) return;
      entry.selectedPartId = parsed.data.partId;
      broadcast(joined.roomId);
    });

    socket.on("disconnect", () => {
      if (!joined) return;
      const members = presence.get(joined.roomId);
      members?.delete(socket.id);
      if (members && members.size === 0) presence.delete(joined.roomId);
      broadcast(joined.roomId);
    });
  });

  const events: RoomEvents = {
    revision(notice: RevisionNotice, authorId: string) {
      lastActions.set(`${notice.roomId}|${authorId}`, `r${notice.revision.number} · ${notice.revision.summary}`);
      io.to(notice.roomId).emit("revision:new", notice);
      broadcast(notice.roomId);
    },
    renamed(roomId: string, name: string) {
      io.to(roomId).emit("room:renamed", { roomId, name });
    },
    stage(socketId: string | null, stage: ProposalStage, detail?: string) {
      if (socketId) io.to(socketId).emit("proposal:stage", { stage, detail: detail ?? null });
    },
  };
  service.events = events;
  log.info("realtime attached");
  return io;
}
