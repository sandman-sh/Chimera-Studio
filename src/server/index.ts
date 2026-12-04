// Chimera Studio server entry. One process: API, Socket.IO, geometry worker, SQLite, frontend.
import { resolve } from "node:path";
import { FixtureProvider } from "./ai/fixture.ts";
import { MetaProvider, metaConfigFromEnv } from "./ai/meta.ts";
import { OpenRouterProvider, openRouterConfigFromEnv } from "./ai/openrouter.ts";
import type { AiProvider } from "./ai/provider.ts";
import { createApp } from "./app.ts";
import { Db } from "./db.ts";
import { FileStore } from "./files.ts";
import { GeometryEngine } from "./geometry/engine.ts";
import { log } from "./log.ts";
import { RoomService } from "./rooms.ts";

export function providerFromEnv(env = process.env): AiProvider {
  const name = (env.AI_PROVIDER || "openrouter").toLowerCase();
  if (name === "fixture") return new FixtureProvider();
  if (name === "meta") return new MetaProvider(metaConfigFromEnv(env));
  if (name !== "openrouter") log.warn("unknown AI_PROVIDER, using openrouter", { name });
  return new OpenRouterProvider(openRouterConfigFromEnv(env));
}

export async function startServer(opts: { port: number; host: string; dataDir: string; dev: boolean; ai?: AiProvider }) {
  const dataDir = resolve(opts.dataDir);
  const db = new Db(resolve(dataDir, "chimera.sqlite"));
  const files = new FileStore(resolve(dataDir, "files"));
  const geo = new GeometryEngine();
  const service = new RoomService({ db, geo, ai: opts.ai ?? providerFromEnv(), files });
  const server = await createApp(service, { dev: opts.dev, clientDir: resolve(import.meta.dirname, "../../dist/client") });
  await new Promise<void>((r) => server.httpServer.listen(opts.port, opts.host, () => r()));
  const addr = server.httpServer.address();
  const port = typeof addr === "object" && addr ? addr.port : opts.port;
  log.info("chimera studio listening", { url: `http://${opts.host === "0.0.0.0" ? "localhost" : opts.host}:${port}`, dev: opts.dev, ai: service.aiStatus() });
  return {
    port,
    service,
    async close() {
      await server.close();
      await geo.close();
      db.close();
    },
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);
if (isMain) {
  const dev = process.argv.includes("--dev");
  const running = await startServer({
    port: Number(process.env.PORT ?? 3000),
    host: process.env.HOST ?? "127.0.0.1",
    dataDir: process.env.DATA_DIR ?? "./data",
    dev,
  });
  const shutdown = async () => {
    log.info("shutting down");
    await running.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
