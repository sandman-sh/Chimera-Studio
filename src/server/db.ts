// SQLite persistence (node:sqlite). Rooms, immutable revisions and proposals.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { FitReport, FitStatus } from "../shared/fit.ts";
import type { Operation } from "../shared/operations.ts";
import type { Scene } from "../shared/scene.ts";
import type { PartStats } from "./geometry/types.ts";
import type { Author, RevisionKind } from "../shared/api.ts";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  current_revision_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS revisions (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  number INTEGER NOT NULL,
  parent_id TEXT,
  scene_source_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  summary TEXT NOT NULL,
  changes_json TEXT NOT NULL,
  operations_json TEXT NOT NULL,
  scene_json TEXT NOT NULL,
  fit_json TEXT,
  fit_status TEXT NOT NULL,
  parts_json TEXT NOT NULL,
  glb_file TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(room_id, number)
);
CREATE TRIGGER IF NOT EXISTS revisions_immutable BEFORE UPDATE ON revisions
BEGIN SELECT RAISE(ABORT, 'revisions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS revisions_no_delete BEFORE DELETE ON revisions
BEGIN SELECT RAISE(ABORT, 'revisions are immutable'); END;
CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  base_revision_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  source TEXT NOT NULL,
  summary TEXT NOT NULL,
  changes_json TEXT NOT NULL,
  operations_json TEXT NOT NULL,
  scene_json TEXT NOT NULL,
  fit_json TEXT,
  fit_status TEXT NOT NULL,
  parts_json TEXT NOT NULL,
  touched_json TEXT NOT NULL,
  glb_file TEXT,
  status TEXT NOT NULL,
  applied_revision_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS revisions_room ON revisions(room_id, number);
CREATE INDEX IF NOT EXISTS proposals_room ON proposals(room_id);
`;

export type RoomRow = { id: string; name: string; current_revision_id: string; created_at: string; updated_at: string };

export type RevisionRecord = {
  id: string;
  roomId: string;
  number: number;
  parentId: string | null;
  sceneSourceId: string;
  kind: RevisionKind;
  author: Author;
  summary: string;
  changes: string[];
  operations: Operation[];
  scene: Scene;
  fit: FitReport | null;
  fitStatus: FitStatus;
  parts: PartStats[];
  glbFile: string | null;
  createdAt: string;
};

export type ProposalStatus = "ready" | "applied" | "discarded" | "stale";
export type ProposalRecord = {
  id: string;
  roomId: string;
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
  parts: PartStats[];
  touched: { parts: string[]; removed: string[]; references: string[] };
  glbFile: string | null;
  status: ProposalStatus;
  appliedRevisionId: string | null;
  createdAt: string;
};

type Row = Record<string, unknown>;

export class Db {
  readonly sql: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.sql = new DatabaseSync(path);
    this.sql.exec(SCHEMA);
  }

  close() {
    this.sql.close();
  }

  /** Run fn inside BEGIN IMMEDIATE ... COMMIT; rolls back on throw. fn must be synchronous. */
  tx<T>(fn: () => T): T {
    this.sql.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.sql.exec("COMMIT");
      return out;
    } catch (e) {
      this.sql.exec("ROLLBACK");
      throw e;
    }
  }

  insertRoom(room: RoomRow) {
    this.sql
      .prepare("INSERT INTO rooms (id, name, current_revision_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(room.id, room.name, room.current_revision_id, room.created_at, room.updated_at);
  }

  getRoom(id: string): RoomRow | null {
    return (this.sql.prepare("SELECT * FROM rooms WHERE id = ?").get(id) as RoomRow | undefined) ?? null;
  }

  setRoomName(id: string, name: string) {
    this.sql.prepare("UPDATE rooms SET name = ?, updated_at = ? WHERE id = ?").run(name, now(), id);
  }

  setCurrentRevision(roomId: string, revisionId: string) {
    this.sql.prepare("UPDATE rooms SET current_revision_id = ?, updated_at = ? WHERE id = ?").run(revisionId, now(), roomId);
  }

  insertRevision(r: RevisionRecord) {
    this.sql
      .prepare(
        `INSERT INTO revisions (id, room_id, number, parent_id, scene_source_id, kind, author_id, author_name, summary,
          changes_json, operations_json, scene_json, fit_json, fit_status, parts_json, glb_file, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        r.id, r.roomId, r.number, r.parentId, r.sceneSourceId, r.kind, r.author.id, r.author.name, r.summary,
        JSON.stringify(r.changes), JSON.stringify(r.operations), JSON.stringify(r.scene),
        r.fit ? JSON.stringify(r.fit) : null, r.fitStatus, JSON.stringify(r.parts), r.glbFile, r.createdAt,
      );
  }

  getRevision(id: string): RevisionRecord | null {
    const row = this.sql.prepare("SELECT * FROM revisions WHERE id = ?").get(id) as Row | undefined;
    return row ? toRevision(row) : null;
  }

  nextRevisionNumber(roomId: string): number {
    const row = this.sql.prepare("SELECT COALESCE(MAX(number), 0) AS n FROM revisions WHERE room_id = ?").get(roomId) as { n: number };
    return Number(row.n) + 1;
  }

  listRevisions(roomId: string, limit = 200): RevisionRecord[] {
    const rows = this.sql
      .prepare("SELECT * FROM revisions WHERE room_id = ? ORDER BY number DESC LIMIT ?")
      .all(roomId, limit) as Row[];
    return rows.map(toRevision);
  }

  insertProposal(p: ProposalRecord) {
    this.sql
      .prepare(
        `INSERT INTO proposals (id, room_id, base_revision_id, author_id, author_name, prompt, source, summary,
          changes_json, operations_json, scene_json, fit_json, fit_status, parts_json, touched_json, glb_file, status,
          applied_revision_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        p.id, p.roomId, p.baseRevisionId, p.author.id, p.author.name, p.prompt, p.source, p.summary,
        JSON.stringify(p.changes), JSON.stringify(p.operations), JSON.stringify(p.scene),
        p.fit ? JSON.stringify(p.fit) : null, p.fitStatus, JSON.stringify(p.parts), JSON.stringify(p.touched),
        p.glbFile, p.status, p.appliedRevisionId, p.createdAt,
      );
  }

  getProposal(id: string): ProposalRecord | null {
    const row = this.sql.prepare("SELECT * FROM proposals WHERE id = ?").get(id) as Row | undefined;
    return row ? toProposal(row) : null;
  }

  setProposalStatus(id: string, status: ProposalStatus, appliedRevisionId: string | null = null) {
    this.sql.prepare("UPDATE proposals SET status = ?, applied_revision_id = ? WHERE id = ?").run(status, appliedRevisionId, id);
  }
}

export function now() {
  return new Date().toISOString();
}

function toRevision(row: Row): RevisionRecord {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    number: Number(row.number),
    parentId: (row.parent_id as string | null) ?? null,
    sceneSourceId: String(row.scene_source_id),
    kind: row.kind as RevisionKind,
    author: { id: String(row.author_id), name: String(row.author_name) },
    summary: String(row.summary),
    changes: JSON.parse(String(row.changes_json)),
    operations: JSON.parse(String(row.operations_json)),
    scene: JSON.parse(String(row.scene_json)),
    fit: row.fit_json ? JSON.parse(String(row.fit_json)) : null,
    fitStatus: row.fit_status as FitStatus,
    parts: JSON.parse(String(row.parts_json)),
    glbFile: (row.glb_file as string | null) ?? null,
    createdAt: String(row.created_at),
  };
}

function toProposal(row: Row): ProposalRecord {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    baseRevisionId: String(row.base_revision_id),
    author: { id: String(row.author_id), name: String(row.author_name) },
    prompt: String(row.prompt),
    source: row.source as ProposalRecord["source"],
    summary: String(row.summary),
    changes: JSON.parse(String(row.changes_json)),
    operations: JSON.parse(String(row.operations_json)),
    scene: JSON.parse(String(row.scene_json)),
    fit: row.fit_json ? JSON.parse(String(row.fit_json)) : null,
    fitStatus: row.fit_status as FitStatus,
    parts: JSON.parse(String(row.parts_json)),
    touched: JSON.parse(String(row.touched_json)),
    glbFile: (row.glb_file as string | null) ?? null,
    status: row.status as ProposalStatus,
    appliedRevisionId: (row.applied_revision_id as string | null) ?? null,
    createdAt: String(row.created_at),
  };
}
