// Geometry worker thread: owns one Forma WASM engine and runs one job at a time.
import { parentPort } from "node:worker_threads";
import { loadForma, type FormaEngine } from "forma-3d";
import { build, exportScene } from "./forma-run.ts";
import type { GeometryJob } from "./types.ts";

let engine: FormaEngine | null = null;

async function getEngine(): Promise<FormaEngine> {
  // loadForma evicts a trapped instance from its cache, so a fresh call recovers after a WASM trap.
  if (!engine || (engine as unknown as { _trapped?: boolean })._trapped) engine = await loadForma();
  return engine;
}

parentPort!.on("message", async (msg: { id: number; job: GeometryJob }) => {
  const { id, job } = msg;
  try {
    const e = await getEngine();
    const result =
      job.kind === "build"
        ? build(e, job.scene, job.fit, (stage) => parentPort!.postMessage({ id, progress: stage }))
        : exportScene(e, job.scene, job.format, job.bodyName);
    parentPort!.postMessage({ id, result });
  } catch (err) {
    parentPort!.postMessage({
      id,
      result: {
        ok: false,
        error: {
          code: "geometry_failed",
          message: err instanceof Error ? err.message : String(err),
          stepLabel: null,
          partId: null,
        },
      },
    });
  }
});
