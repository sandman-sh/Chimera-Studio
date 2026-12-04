// Queues geometry jobs to a worker thread with a hard time limit. A job that exceeds the limit terminates the
// worker (stopping the WASM computation) and a fresh worker serves the next job.
import { Worker } from "node:worker_threads";
import type { Scene } from "../../shared/scene.ts";
import type { BuildOutput, ExportFormat, ExportOutput, GeometryJob, JobFailure } from "./types.ts";
import { log } from "../log.ts";

export const DEFAULT_TIMEOUT_MS = Number(process.env.GEOMETRY_TIMEOUT_MS ?? 15_000);

type Pending = {
  id: number;
  job: GeometryJob;
  resolve: (r: unknown) => void;
  timeoutMs: number;
  onProgress?: (stage: "checking") => void;
};

export type BuildOptions = { fit?: boolean; timeoutMs?: number; onProgress?: (stage: "checking") => void };

export class GeometryEngine {
  private worker: Worker | null = null;
  private queue: Pending[] = [];
  private active: (Pending & { timer: NodeJS.Timeout }) | null = null;
  private nextId = 1;
  private closed = false;

  build(scene: Scene, opts: BuildOptions = {}): Promise<BuildOutput | JobFailure> {
    return this.enqueue({ kind: "build", scene, fit: opts.fit ?? true }, opts.timeoutMs, opts.onProgress) as Promise<
      BuildOutput | JobFailure
    >;
  }

  export(scene: Scene, format: ExportFormat, bodyName: string, timeoutMs?: number): Promise<ExportOutput | JobFailure> {
    return this.enqueue({ kind: "export", scene, format, bodyName }, timeoutMs) as Promise<ExportOutput | JobFailure>;
  }

  async close() {
    this.closed = true;
    const w = this.worker;
    this.worker = null;
    if (w) await w.terminate();
  }

  private enqueue(job: GeometryJob, timeoutMs = DEFAULT_TIMEOUT_MS, onProgress?: Pending["onProgress"]): Promise<unknown> {
    if (this.closed) return Promise.resolve(fail("geometry engine is shut down"));
    return new Promise((resolve) => {
      this.queue.push({ id: this.nextId++, job, resolve, timeoutMs, onProgress });
      this.pump();
    });
  }

  private spawn(): Worker {
    const w = new Worker(new URL("./worker.ts", import.meta.url));
    w.on("message", (msg: { id: number; result?: unknown; progress?: "checking" }) => {
      if (!this.active || this.active.id !== msg.id) return;
      if (msg.progress) {
        this.active.onProgress?.(msg.progress);
        return;
      }
      clearTimeout(this.active.timer);
      const done = this.active;
      this.active = null;
      done.resolve(msg.result);
      this.pump();
    });
    w.on("error", (err) => {
      log.error("geometry worker crashed", { err: String(err) });
      if (this.worker === w) this.restart(fail("The geometry engine stopped unexpectedly. Try again."));
    });
    w.on("exit", () => {
      if (this.worker === w) {
        this.worker = null;
        if (this.active) this.restart(fail("The geometry engine stopped unexpectedly. Try again."));
      }
    });
    w.unref();
    return w;
  }

  private restart(result: JobFailure) {
    const w = this.worker;
    this.worker = null;
    if (w) void w.terminate();
    if (this.active) {
      clearTimeout(this.active.timer);
      const done = this.active;
      this.active = null;
      done.resolve(result);
    }
    this.pump();
  }

  private pump() {
    if (this.active || this.queue.length === 0 || this.closed) return;
    const next = this.queue.shift()!;
    if (!this.worker) this.worker = this.spawn();
    const timer = setTimeout(() => {
      log.warn("geometry job timed out", { kind: next.job.kind, timeoutMs: next.timeoutMs });
      this.restart({
        ok: false,
        error: {
          code: "geometry_timeout",
          message: `Geometry took longer than ${Math.round(next.timeoutMs / 1000)} s and was stopped.`,
          stepLabel: null,
          partId: null,
        },
      });
    }, next.timeoutMs);
    this.active = { ...next, timer };
    this.worker.postMessage({ id: next.id, job: next.job });
  }
}

function fail(message: string): JobFailure {
  return { ok: false, error: { code: "geometry_failed", message, stepLabel: null, partId: null } };
}
