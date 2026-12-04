// HTTP API, file downloads and frontend, all on one origin.
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { type ApiErrorBody, displayNameOk } from "../shared/api.ts";
import { LIMITS, OperationListSchema, formatZodError } from "../shared/operations.ts";
import { log } from "./log.ts";
import { attachRealtime } from "./realtime.ts";
import { ROOM_ID, type RoomService, ServiceError } from "./rooms.ts";

const AuthorSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{6,40}$/),
  name: z.string().refine(displayNameOk, "Display names use 1-32 letters, numbers, spaces, - _ . '"),
});
const RevId = z.string().regex(/^rev_[a-f0-9]{16}$/);
const SocketId = z.string().max(40).nullable().optional();
const RoomName = z.string().trim().min(1).max(60);

const schemas = {
  createRoom: z.object({ name: RoomName.optional(), author: AuthorSchema }),
  rename: z.object({ name: RoomName }),
  propose: z.object({
    author: AuthorSchema,
    prompt: z.string().trim().min(2).max(LIMITS.maxPromptLength),
    conversation: z
      .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(600) }).strict())
      .max(10)
      .default([]),
    baseRevisionId: RevId,
    selectedPartId: z.string().max(60).nullable(),
    socketId: SocketId,
  }),
  proposeOps: z.object({
    author: AuthorSchema,
    baseRevisionId: RevId,
    operations: OperationListSchema,
    summary: z.string().max(160).nullable(),
    source: z.enum(["fit", "manual"]),
    socketId: SocketId,
  }),
  edit: z.object({
    author: AuthorSchema,
    baseRevisionId: RevId,
    operations: OperationListSchema,
    summary: z.string().max(160).optional(),
    socketId: SocketId,
  }),
  base: z.object({ author: AuthorSchema, baseRevisionId: RevId }),
  example: z.object({ author: AuthorSchema, baseRevisionId: RevId, example: z.enum(["usb-hub", "dev-board", "shelf-bracket"]).optional() }),
  apply: z.object({ author: AuthorSchema }),
  regenerate: z.object({ author: AuthorSchema, socketId: SocketId }),
};

type Handler = (req: Request, res: Response) => Promise<unknown> | unknown;

/**
 * Fixed-window limits for requests that reach the paid AI provider. A public deployment shares one server-side key,
 * so this bounds what any single visitor (or the whole internet) can spend per hour. Fixture mode is exempt.
 */
export function aiRateLimiter(opts: { perIpPerHour: number; globalPerHour: number; now?: () => number }) {
  const windowMs = 60 * 60 * 1000;
  const now = opts.now ?? Date.now;
  let windowStart = now();
  let global = 0;
  const perIp = new Map<string, number>();
  return (ip: string): { ok: true } | { ok: false; retryAfterS: number; scope: "ip" | "global" } => {
    const t = now();
    if (t - windowStart >= windowMs) {
      windowStart = t;
      global = 0;
      perIp.clear();
    }
    const retryAfterS = Math.ceil((windowStart + windowMs - t) / 1000);
    const used = perIp.get(ip) ?? 0;
    if (used >= opts.perIpPerHour) return { ok: false, retryAfterS, scope: "ip" };
    if (global >= opts.globalPerHour) return { ok: false, retryAfterS, scope: "global" };
    perIp.set(ip, used + 1);
    global += 1;
    return { ok: true };
  };
}
const route = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res)).catch(next);
};

function body<T extends z.ZodType>(schema: T, req: Request): z.infer<T> {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) throw new ServiceError("bad_request", 400, formatZodError(parsed.error), "Check the values and try again.");
  return parsed.data;
}

function param(req: Request, name: string, pattern: RegExp) {
  const v = String(req.params[name] ?? "");
  if (!pattern.test(v)) throw new ServiceError("not_found", 404, "Not found.");
  return v;
}

export async function createApp(service: RoomService, opts: { dev: boolean; clientDir: string }) {
  const app = express();
  app.disable("x-powered-by");
  // Behind a TLS-terminating proxy (Render, Fly, Railway, nginx) set TRUST_PROXY=1 so req.ip is the visitor's address.
  if (process.env.TRUST_PROXY) app.set("trust proxy", /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
  const limitAi = aiRateLimiter({
    perIpPerHour: Number(process.env.AI_RATE_LIMIT_PER_IP ?? 30),
    globalPerHour: Number(process.env.AI_RATE_LIMIT_GLOBAL ?? 300),
  });
  const guardAi = (req: Request) => {
    if (service.aiStatus().provider === "fixture") return;
    const r = limitAi(req.ip ?? "unknown");
    if (!r.ok) {
      throw new ServiceError(
        "ai_busy",
        429,
        r.scope === "ip" ? "You have reached this server's hourly limit for Siro requests." : "This server has reached its hourly limit for Siro requests.",
        `Try again in about ${Math.ceil(r.retryAfterS / 60)} min. Inspector edits, Fit Lab cutouts and export keep working.`,
      );
    }
  };
  app.use(express.json({ limit: "256kb" }));
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, ai: service.aiStatus() });
  });

  app.post("/api/rooms", route((req, res) => {
    const b = body(schemas.createRoom, req);
    res.status(201).json(service.createRoom(b.name ?? "USB hub desk mount", b.author));
  }));

  app.get("/api/rooms/:roomId", route((req, res) => {
    res.json(service.state(param(req, "roomId", ROOM_ID)));
  }));

  app.patch("/api/rooms/:roomId", route((req, res) => {
    const b = body(schemas.rename, req);
    service.rename(param(req, "roomId", ROOM_ID), b.name);
    res.json({ ok: true });
  }));

  app.get("/api/rooms/:roomId/revisions/:revId", route((req, res) => {
    res.json(service.revision(param(req, "roomId", ROOM_ID), param(req, "revId", /^rev_[a-f0-9]{16}$/)));
  }));

  app.post("/api/rooms/:roomId/proposals", route(async (req, res) => {
    const b = body(schemas.propose, req);
    guardAi(req);
    res.json(await service.proposeFromPrompt(param(req, "roomId", ROOM_ID), { ...b, socketId: b.socketId ?? null }));
  }));

  app.post("/api/rooms/:roomId/proposals/operations", route(async (req, res) => {
    const b = body(schemas.proposeOps, req);
    const proposal = await service.proposeOperations(param(req, "roomId", ROOM_ID), { ...b, socketId: b.socketId ?? null });
    res.json({ kind: "proposal", proposal });
  }));

  app.post("/api/proposals/:proposalId/apply", route((req, res) => {
    const b = body(schemas.apply, req);
    res.json(service.applyProposal(param(req, "proposalId", /^prop_[a-f0-9]{16}$/), b.author));
  }));

  app.post("/api/proposals/:proposalId/discard", route((req, res) => {
    service.discardProposal(param(req, "proposalId", /^prop_[a-f0-9]{16}$/));
    res.json({ ok: true });
  }));

  app.post("/api/proposals/:proposalId/regenerate", route(async (req, res) => {
    const b = body(schemas.regenerate, req);
    guardAi(req);
    res.json(await service.regenerate(param(req, "proposalId", /^prop_[a-f0-9]{16}$/), { author: b.author, socketId: b.socketId ?? null }));
  }));

  app.post("/api/rooms/:roomId/edits", route(async (req, res) => {
    const b = body(schemas.edit, req);
    res.json(await service.commitDirect(param(req, "roomId", ROOM_ID), { ...b, socketId: b.socketId ?? null }));
  }));

  app.post("/api/rooms/:roomId/example", route(async (req, res) => {
    const b = body(schemas.example, req);
    res.json(await service.loadExample(param(req, "roomId", ROOM_ID), b));
  }));

  app.post("/api/rooms/:roomId/undo", route(async (req, res) => {
    const b = body(schemas.base, req);
    res.json(await service.undo(param(req, "roomId", ROOM_ID), b));
  }));

  app.get("/api/rooms/:roomId/revisions/:revId/export", route(async (req, res) => {
    const format = z.enum(["stl", "3mf", "glb"]).safeParse(req.query.format);
    if (!format.success) throw new ServiceError("bad_request", 400, "format must be stl, 3mf or glb");
    const out = await service.exportRevision(
      param(req, "roomId", ROOM_ID),
      param(req, "revId", /^rev_[a-f0-9]{16}$/),
      format.data,
    );
    res.setHeader("Content-Type", out.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${out.filename}"`);
    res.setHeader("X-Units", "millimetre");
    res.send(out.bytes);
  }));

  app.get("/files/:roomId/:bucket/:file", (req, res) => {
    const roomId = String(req.params.roomId);
    const bucket = String(req.params.bucket);
    const file = String(req.params.file);
    if (!ROOM_ID.test(roomId) || !/^(rev|prop)_[a-f0-9]{16}$/.test(bucket) || file !== "model.glb") {
      res.status(404).end();
      return;
    }
    const bytes = service.readFile(roomId, bucket, file);
    if (!bytes) {
      res.status(404).end();
      return;
    }
    res.setHeader("Content-Type", "model/gltf-binary");
    // Revision files are immutable.
    res.setHeader("Cache-Control", bucket.startsWith("rev_") ? "public, max-age=31536000, immutable" : "no-store");
    res.send(bytes);
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: { code: "not_found", message: "Unknown API route." } } satisfies ApiErrorBody);
  });

  const httpServer = createServer(app);
  const io = attachRealtime(httpServer, service);

  let vite: { close(): Promise<void> } | null = null;
  if (opts.dev) {
    const { createServer: createVite } = await import("vite");
    const v = await createVite({ server: { middlewareMode: true, hmr: { server: httpServer } }, appType: "spa" });
    app.use(v.middlewares);
    vite = v;
  } else {
    const dir = resolve(opts.clientDir);
    if (!existsSync(resolve(dir, "index.html"))) {
      log.warn("frontend build missing; run npm run build", { dir });
    }
    app.use(express.static(dir, { index: false, maxAge: "1h" }));
    app.get(/^\/(?!api\/|files\/|socket\.io\/).*/, (_req, res) => {
      res.sendFile(resolve(dir, "index.html"));
    });
  }

  // Errors: ServiceError -> its status; anything else -> logged 500 with no internals.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ServiceError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message, action: err.action, ...err.extra } } satisfies ApiErrorBody);
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: { code: "bad_request", message: formatZodError(err) } } satisfies ApiErrorBody);
      return;
    }
    if (err && typeof err === "object" && "type" in err && (err as { type: string }).type === "entity.parse.failed") {
      res.status(400).json({ error: { code: "bad_request", message: "Request body is not valid JSON." } } satisfies ApiErrorBody);
      return;
    }
    if (err && typeof err === "object" && "type" in err && (err as { type: string }).type === "entity.too.large") {
      res.status(413).json({ error: { code: "bad_request", message: "Request body is too large.", action: "Send a smaller request." } } satisfies ApiErrorBody);
      return;
    }
    log.error("unhandled error", { error: err instanceof Error ? err.stack : String(err) });
    res.status(500).json({ error: { code: "internal", message: "Something went wrong on the server.", action: "Try again. Your committed model is safe." } } satisfies ApiErrorBody);
  });

  return {
    app,
    httpServer,
    io,
    async close() {
      io.close();
      await vite?.close();
      await new Promise<void>((r) => httpServer.close(() => r()));
    },
  };
}
