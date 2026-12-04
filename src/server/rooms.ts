// Room service: proposals (preview), commits (revisions), undo, example loading and exports.
// Rules: .kiro/steering/chimera-rules.md
import { randomBytes } from "node:crypto";
import type {
  AiStatus,
  Author,
  ErrorCode,
  ProposalDTO,
  ProposalStage,
  ProposeResponse,
  RevisionDTO,
  RevisionKind,
  RevisionNotice,
  RevisionSummary,
  RoomState,
} from "../shared/api.ts";
import { OperationError, applyOperations, type ApplyResult } from "../shared/apply.ts";
import { EXAMPLES, type ExampleId } from "../shared/example.ts";
import type { Operation } from "../shared/operations.ts";
import { type Scene, emptyScene } from "../shared/scene.ts";
import { AiError, type AiProvider } from "./ai/provider.ts";
import { planValidator } from "./ai/plan.ts";
import { Db, type ProposalRecord, type RevisionRecord, now } from "./db.ts";
import { FileStore } from "./files.ts";
import type { GeometryEngine } from "./geometry/engine.ts";
import type { BuildOutput, ExportFormat, GeometryFailure } from "./geometry/types.ts";
import { log } from "./log.ts";

export class ServiceError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly action?: string;
  readonly extra: Record<string, unknown>;
  constructor(code: ErrorCode, status: number, message: string, action?: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.action = action;
    this.extra = extra;
  }
}

export interface RoomEvents {
  revision(notice: RevisionNotice, authorId: string): void;
  renamed(roomId: string, name: string): void;
  stage(socketId: string | null, stage: ProposalStage, detail?: string): void;
}

export const ROOM_ID = /^[A-Za-z0-9_-]{10,32}$/;
const GLB = "model.glb";

const id = (prefix: string, bytes = 8) => `${prefix}_${randomBytes(bytes).toString("hex")}`;

export class RoomService {
  readonly db: Db;
  readonly geo: GeometryEngine;
  readonly ai: AiProvider;
  readonly files: FileStore;
  events: RoomEvents;

  constructor(opts: { db: Db; geo: GeometryEngine; ai: AiProvider; files: FileStore; events?: RoomEvents }) {
    this.db = opts.db;
    this.geo = opts.geo;
    this.ai = opts.ai;
    this.files = opts.files;
    this.events = opts.events ?? { revision() {}, renamed() {}, stage() {} };
  }

  aiStatus(): AiStatus {
    return this.ai.status();
  }

  // ---------- rooms ----------

  createRoom(name: string, author: Author): RoomState {
    const roomId = randomBytes(9).toString("base64url");
    const revId = id("rev");
    const t = now();
    const scene = emptyScene();
    this.db.tx(() => {
      this.db.insertRoom({ id: roomId, name, current_revision_id: revId, created_at: t, updated_at: t });
      this.db.insertRevision({
        id: revId,
        roomId,
        number: 1,
        parentId: null,
        sceneSourceId: revId,
        kind: "initial",
        author,
        summary: "Room created",
        changes: [],
        operations: [],
        scene,
        fit: null,
        fitStatus: "clear",
        parts: [],
        glbFile: null,
        createdAt: t,
      });
    });
    log.info("room created", { roomId });
    return this.state(roomId);
  }

  state(roomId: string): RoomState {
    const room = this.room(roomId);
    const current = this.db.getRevision(room.current_revision_id)!;
    return {
      room: { id: room.id, name: room.name, createdAt: room.created_at },
      current: this.revisionDTO(current),
      history: this.db.listRevisions(roomId).map(summaryOf),
      ai: this.ai.status(),
    };
  }

  rename(roomId: string, name: string) {
    this.room(roomId);
    this.db.setRoomName(roomId, name);
    this.events.renamed(roomId, name);
  }

  revision(roomId: string, revisionId: string): RevisionDTO {
    const rev = this.db.getRevision(revisionId);
    if (!rev || rev.roomId !== roomId) throw new ServiceError("not_found", 404, "That revision does not exist in this room.");
    return this.revisionDTO(rev);
  }

  // ---------- proposals (preview) ----------

  async proposeFromPrompt(
    roomId: string,
    req: { author: Author; prompt: string; conversation?: { role: "user" | "assistant"; content: string }[]; baseRevisionId: string; selectedPartId: string | null; socketId: string | null },
  ): Promise<ProposeResponse> {
    const base = this.requireCurrent(roomId, req.baseRevisionId);
    const status = this.ai.status();
    if (!status.configured) {
      throw new ServiceError("ai_unavailable", 503, status.reason ?? "AI is not configured.", "Edit dimensions directly in the inspector, or ask the host to set the AI key.");
    }
    const requestId = id("ai", 6);
    this.events.stage(req.socketId, "planning");
    let plan;
    try {
      plan = await this.ai.plan(
        {
          requestId,
          prompt: req.prompt,
          conversation: req.conversation ?? [],
          scene: base.scene,
          selectedPartId: req.selectedPartId && base.scene.parts.some((p) => p.id === req.selectedPartId) ? req.selectedPartId : null,
          fit: base.fit,
        },
        planValidator(base.scene),
      );
    } catch (e) {
      this.events.stage(req.socketId, "failed");
      if (e instanceof AiError) {
        const map = {
          ai_unavailable: [503, "Edit dimensions directly in the inspector, or ask the host to check the AI key."],
          ai_busy: [503, "Wait a moment and send the prompt again."],
          ai_failed: [502, "Send the prompt again, or make the change in the inspector."],
          ai_invalid: [422, "Rephrase the request with exact sizes and the part name, or use the inspector."],
        } as const;
        const [statusCode, action] = map[e.code];
        throw new ServiceError(e.code, statusCode, e.message, action, { requestId });
      }
      log.error("ai planning crashed", { requestId, error: String(e) });
      throw new ServiceError("ai_failed", 502, "Planning the edit failed.", "Send the prompt again, or use the inspector.");
    }
    if (plan.kind === "clarify") {
      this.events.stage(req.socketId, "done");
      return { kind: "clarify", question: plan.question!, summary: plan.summary };
    }
    const proposal = await this.buildProposal(base, {
      author: req.author,
      prompt: req.prompt,
      source: "ai",
      summary: plan.summary,
      operations: plan.operations,
      socketId: req.socketId,
    });
    return { kind: "proposal", proposal };
  }

  /** Proposal from explicit operations (Fit Lab "Propose cutout", manual previews). No AI involved. */
  async proposeOperations(
    roomId: string,
    req: { author: Author; baseRevisionId: string; operations: Operation[]; summary: string | null; source: "fit" | "manual"; socketId: string | null },
  ): Promise<ProposalDTO> {
    const base = this.requireCurrent(roomId, req.baseRevisionId);
    return this.buildProposal(base, {
      author: req.author,
      prompt: "",
      source: req.source,
      summary: req.summary,
      operations: req.operations,
      socketId: req.socketId,
    });
  }

  /** Re-run a stale proposal against the newest revision (same prompt, or same operations for non-AI sources). */
  async regenerate(proposalId: string, req: { author: Author; socketId: string | null }): Promise<ProposeResponse> {
    const p = this.db.getProposal(proposalId);
    if (!p) throw new ServiceError("not_found", 404, "That preview no longer exists.");
    const room = this.room(p.roomId);
    if (p.source === "ai") {
      return this.proposeFromPrompt(p.roomId, {
        author: req.author,
        prompt: p.prompt,
        baseRevisionId: room.current_revision_id,
        selectedPartId: p.touched.parts[0] ?? null,
        socketId: req.socketId,
      });
    }
    const proposal = await this.proposeOperations(p.roomId, {
      author: req.author,
      baseRevisionId: room.current_revision_id,
      operations: p.operations,
      summary: p.summary,
      source: p.source === "fit" ? "fit" : "manual",
      socketId: req.socketId,
    });
    return { kind: "proposal", proposal };
  }

  private async buildProposal(
    base: RevisionRecord,
    req: { author: Author; prompt: string; source: ProposalRecord["source"]; summary: string | null; operations: Operation[]; socketId: string | null },
  ): Promise<ProposalDTO> {
    const applied = this.applyOrThrow(base.scene, req.operations);
    this.events.stage(req.socketId, "building");
    const built = await this.buildOrThrow(applied.scene, req.socketId);
    const pid = id("prop");
    const glbFile = built.glb ? GLB : null;
    if (built.glb) this.files.write(base.roomId, pid, GLB, built.glb);
    const record: ProposalRecord = {
      id: pid,
      roomId: base.roomId,
      baseRevisionId: base.id,
      author: req.author,
      prompt: req.prompt,
      source: req.source,
      summary: (req.summary && req.summary.trim()) || applied.changes[0] || "Edit",
      changes: applied.changes,
      operations: req.operations,
      scene: applied.scene,
      fit: built.fit,
      fitStatus: built.fit?.status ?? "clear",
      parts: built.parts,
      touched: { parts: applied.touchedParts, removed: applied.removedParts, references: applied.touchedReferences },
      glbFile,
      status: "ready",
      appliedRevisionId: null,
      createdAt: now(),
    };
    this.db.insertProposal(record);
    this.events.stage(req.socketId, "done");
    return this.proposalDTO(record);
  }

  // ---------- commits ----------

  applyProposal(proposalId: string, author: Author): RevisionDTO {
    const p = this.db.getProposal(proposalId);
    if (!p) throw new ServiceError("not_found", 404, "That preview no longer exists.");
    if (p.status === "applied" || p.status === "discarded") {
      throw new ServiceError("proposal_closed", 409, `This preview was already ${p.status}.`);
    }
    const result = this.db.tx(() => {
      const room = this.room(p.roomId);
      if (room.current_revision_id !== p.baseRevisionId) {
        this.db.setProposalStatus(p.id, "stale");
        return { stale: room.current_revision_id } as const;
      }
      const rev = this.insertRevision(p.roomId, room.current_revision_id, {
        kind: p.source === "fit" ? "fit" : "edit",
        author,
        summary: p.summary,
        changes: p.changes,
        operations: p.operations,
        scene: p.scene,
        fit: p.fit,
        parts: p.parts,
        glbFrom: p.glbFile ? { bucket: p.id, file: p.glbFile } : null,
        sceneSourceId: null,
      });
      this.db.setProposalStatus(p.id, "applied", rev.id);
      return { rev } as const;
    });
    if ("stale" in result) throw this.staleError(result.stale!);
    this.announce(result.rev);
    return this.revisionDTO(result.rev);
  }

  discardProposal(proposalId: string) {
    const p = this.db.getProposal(proposalId);
    if (!p) throw new ServiceError("not_found", 404, "That preview no longer exists.");
    if (p.status === "ready" || p.status === "stale") this.db.setProposalStatus(p.id, "discarded");
  }

  /** Inspector edits and other direct changes: same pipeline, committed immediately. */
  async commitDirect(
    roomId: string,
    req: { author: Author; baseRevisionId: string; operations: Operation[]; kind?: RevisionKind; summary?: string; socketId?: string | null },
  ): Promise<RevisionDTO> {
    const base = this.requireCurrent(roomId, req.baseRevisionId);
    const applied = this.applyOrThrow(base.scene, req.operations);
    const built = await this.buildOrThrow(applied.scene, req.socketId ?? null);
    return this.commitBuilt(roomId, base.id, {
      kind: req.kind ?? "direct",
      author: req.author,
      summary: req.summary || (applied.changes.length === 1 ? applied.changes[0] : `${applied.changes[0]} (+${applied.changes.length - 1} more)`),
      changes: applied.changes,
      operations: req.operations,
      scene: applied.scene,
      built,
      sceneSourceId: null,
    });
  }

  async loadExample(roomId: string, req: { author: Author; baseRevisionId: string; example?: ExampleId }): Promise<RevisionDTO> {
    const base = this.requireCurrent(roomId, req.baseRevisionId);
    if (base.scene.parts.length > 0 || base.scene.references.length > 0) {
      throw new ServiceError("bad_request", 400, "The example can only be loaded into an empty room.", "Create a new room for the example.");
    }
    const ex = EXAMPLES[req.example ?? "usb-hub"];
    const rev = await this.commitDirect(roomId, {
      author: req.author,
      baseRevisionId: req.baseRevisionId,
      operations: ex.operations,
      kind: "example",
      summary: ex.summary,
    });
    // Rooms start with the USB hub name; follow the chosen example so exported file names match.
    const room = this.room(roomId);
    if (room.name === EXAMPLES["usb-hub"].roomName && ex.roomName !== room.name) this.rename(roomId, ex.roomName);
    return rev;
  }

  /** Undo = a new shared revision restoring the scene before the last change. */
  async undo(roomId: string, req: { author: Author; baseRevisionId: string }): Promise<RevisionDTO> {
    const current = this.requireCurrent(roomId, req.baseRevisionId);
    const source = this.db.getRevision(current.sceneSourceId)!;
    const target = source.parentId ? this.db.getRevision(source.parentId) : null;
    if (!target) throw new ServiceError("nothing_to_undo", 409, "There is nothing earlier to undo to.");
    const built = await this.buildOrThrow(target.scene, null);
    return this.commitBuilt(roomId, current.id, {
      kind: "undo",
      author: req.author,
      summary: `Undid r${source.number}: ${source.summary}`.slice(0, 200),
      changes: [`Restored the scene of r${target.number}`],
      operations: [],
      scene: target.scene,
      built,
      sceneSourceId: target.sceneSourceId,
    });
  }

  private commitBuilt(
    roomId: string,
    baseId: string,
    c: { kind: RevisionKind; author: Author; summary: string; changes: string[]; operations: Operation[]; scene: Scene; built: BuildOutput; sceneSourceId: string | null },
  ): RevisionDTO {
    const staging = id("stage");
    if (c.built.glb) this.files.write(roomId, staging, GLB, c.built.glb);
    let result;
    try {
      result = this.commitStaged(roomId, baseId, staging, c);
    } finally {
      // The revision has its own copy of the GLB (or nothing was committed): the staging bucket is never needed again.
      if (c.built.glb) this.files.removeBucket(roomId, staging);
    }
    if ("stale" in result) throw this.staleError(result.stale!);
    this.announce(result.rev);
    return this.revisionDTO(result.rev);
  }
  private commitStaged(
    roomId: string,
    baseId: string,
    staging: string,
    c: { kind: RevisionKind; author: Author; summary: string; changes: string[]; operations: Operation[]; scene: Scene; built: BuildOutput; sceneSourceId: string | null },
  ) {
    return this.db.tx(() => {
      const room = this.room(roomId);
      if (room.current_revision_id !== baseId) return { stale: room.current_revision_id } as const;
      const rev = this.insertRevision(roomId, baseId, {
        kind: c.kind,
        author: c.author,
        summary: c.summary,
        changes: c.changes,
        operations: c.operations,
        scene: c.scene,
        fit: c.built.fit,
        parts: c.built.parts,
        glbFrom: c.built.glb ? { bucket: staging, file: GLB } : null,
        sceneSourceId: c.sceneSourceId,
      });
      return { rev } as const;
    });
  }

  /** Must run inside db.tx. */
  private insertRevision(
    roomId: string,
    parentId: string,
    r: Pick<RevisionRecord, "kind" | "author" | "summary" | "changes" | "operations" | "scene" | "fit" | "parts"> & {
      glbFrom: { bucket: string; file: string } | null;
      sceneSourceId: string | null;
    },
  ): RevisionRecord {
    const revId = id("rev");
    if (r.glbFrom) this.files.copy(roomId, r.glbFrom.bucket, r.glbFrom.file, revId, GLB);
    const rec: RevisionRecord = {
      id: revId,
      roomId,
      number: this.db.nextRevisionNumber(roomId),
      parentId,
      sceneSourceId: r.sceneSourceId ?? revId,
      kind: r.kind,
      author: r.author,
      summary: r.summary,
      changes: r.changes,
      operations: r.operations,
      scene: r.scene,
      fit: r.fit,
      fitStatus: r.fit?.status ?? "clear",
      parts: r.parts,
      glbFile: r.glbFrom ? GLB : null,
      createdAt: now(),
    };
    this.db.insertRevision(rec);
    this.db.setCurrentRevision(roomId, revId);
    return rec;
  }

  private announce(rev: RevisionRecord) {
    log.info("revision committed", { roomId: rev.roomId, revision: rev.number, kind: rev.kind, fit: rev.fitStatus });
    this.events.revision(
      {
        roomId: rev.roomId,
        revision: summaryOf(rev),
        glbUrl: glbUrl(rev),
        sceneSummary: { parts: rev.scene.parts.length, references: rev.scene.references.length },
      },
      rev.author.id,
    );
  }

  // ---------- exports ----------

  async exportRevision(roomId: string, revisionId: string, format: ExportFormat) {
    const room = this.room(roomId);
    const rev = this.db.getRevision(revisionId);
    if (!rev || rev.roomId !== roomId) throw new ServiceError("not_found", 404, "That revision does not exist in this room.");
    const filename = `${slug(room.name)}-r${rev.number}.${format}`;
    const cacheName = `export.${format}`;
    let bytes = this.files.read(roomId, rev.id, cacheName);
    if (!bytes) {
      const out = await this.geo.export(rev.scene, format, `chimera_r${rev.number}`);
      if (!out.ok) throw geometryError(out.error);
      this.files.write(roomId, rev.id, cacheName, out.bytes);
      bytes = Buffer.from(out.bytes);
    }
    const contentType = format === "stl" ? "model/stl" : format === "3mf" ? "model/3mf" : "model/gltf-binary";
    return { bytes, filename, contentType };
  }

  readFile(roomId: string, bucket: string, file: string): Buffer | null {
    try {
      return this.files.read(roomId, bucket, file);
    } catch {
      return null;
    }
  }

  // ---------- helpers ----------

  private room(roomId: string) {
    if (!ROOM_ID.test(roomId)) throw new ServiceError("not_found", 404, "That room does not exist.");
    const room = this.db.getRoom(roomId);
    if (!room) throw new ServiceError("not_found", 404, "That room does not exist.", "Check the link or create a new room.");
    return room;
  }

  private requireCurrent(roomId: string, baseRevisionId: string): RevisionRecord {
    const room = this.room(roomId);
    if (room.current_revision_id !== baseRevisionId) throw this.staleError(room.current_revision_id);
    return this.db.getRevision(room.current_revision_id)!;
  }

  private staleError(currentRevisionId: string) {
    const cur = this.db.getRevision(currentRevisionId);
    return new ServiceError(
      "stale_base",
      409,
      `A teammate committed r${cur?.number ?? "?"} first, so this change was not applied.`,
      "Regenerate against the newest revision.",
      { currentRevisionId },
    );
  }

  private applyOrThrow(scene: Scene, ops: Operation[]): ApplyResult {
    try {
      return applyOperations(scene, ops);
    } catch (e) {
      if (e instanceof OperationError) {
        throw new ServiceError("invalid_operation", 422, e.message, "Adjust the values and try again. The committed model is unchanged.", {
          operationIndex: e.index,
        });
      }
      throw e;
    }
  }

  private async buildOrThrow(scene: Scene, socketId: string | null): Promise<BuildOutput> {
    const out = await this.geo.build(scene, { fit: true, onProgress: () => this.events.stage(socketId, "checking") });
    if (!out.ok) {
      this.events.stage(socketId, "failed", out.error.stepLabel ?? undefined);
      throw geometryError(out.error);
    }
    return out;
  }

  revisionDTO(rev: RevisionRecord): RevisionDTO {
    return { ...summaryOf(rev), operations: rev.operations, scene: rev.scene, fit: rev.fit, parts: rev.parts, glbUrl: glbUrl(rev) };
  }

  proposalDTO(p: ProposalRecord): ProposalDTO {
    return {
      id: p.id,
      baseRevisionId: p.baseRevisionId,
      author: p.author,
      prompt: p.prompt,
      source: p.source,
      summary: p.summary,
      changes: p.changes,
      operations: p.operations,
      scene: p.scene,
      fit: p.fit,
      fitStatus: p.fitStatus,
      parts: p.parts,
      touched: p.touched,
      glbUrl: p.glbFile ? `/files/${p.roomId}/${p.id}/${p.glbFile}` : null,
      status: p.status,
    };
  }
}

function geometryError(e: GeometryFailure) {
  const where = e.stepLabel ? `${e.stepLabel} failed: ` : "";
  return new ServiceError(
    e.code,
    422,
    `${where}${e.message}`,
    "Revise the prompt or the dimensions. The last committed model is unchanged and still downloadable.",
    { stepLabel: e.stepLabel, partId: e.partId },
  );
}

function summaryOf(r: RevisionRecord): RevisionSummary {
  return {
    id: r.id,
    number: r.number,
    parentId: r.parentId,
    kind: r.kind,
    author: r.author,
    summary: r.summary,
    changes: r.changes,
    fitStatus: r.fitStatus,
    createdAt: r.createdAt,
  };
}

function glbUrl(r: RevisionRecord) {
  return r.glbFile ? `/files/${r.roomId}/${r.id}/${r.glbFile}` : null;
}

export function slug(name: string) {
  const s = name
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 40);
  return s || "chimera-room";
}
