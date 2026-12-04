// Live AI smoke test: a real provider request through the full pipeline.
// prompt -> OpenRouter (json_schema structured output) -> validation -> Forma build -> Fit Lab -> apply -> GLB.
// Run: npm run smoke:ai   (reads OPENROUTER_API_KEY and optional OPENROUTER_MODEL from .env)
// Exit codes: 0 pass, 1 fail, 2 not configured.
import { OpenRouterProvider, openRouterConfigFromEnv } from "../../src/server/ai/openrouter.ts";
import { DEMO_PROMPTS } from "../../src/shared/example.ts";
import { MINA, makeService, tempDir } from "../helpers.ts";

process.env.LOG_SILENT ??= "1";
const cfg = openRouterConfigFromEnv();
if (!cfg.apiKey) {
  console.log("SKIP: OPENROUTER_API_KEY is not set. Copy .env.example to .env and add a key.");
  process.exit(2);
}
console.log(`Provider: openrouter  model: ${cfg.model}  endpoint: ${cfg.baseUrl}`);

const tmp = tempDir("chimera-smoke-");
const ctx = makeService(tmp.dir, new OpenRouterProvider(cfg));
let code = 0;
try {
  const { service } = ctx;
  const room = service.createRoom("Live smoke", MINA);
  const ex = await service.loadExample(room.room.id, { author: MINA, baseRevisionId: room.current.id });
  const t0 = Date.now();
  const res = await service.proposeFromPrompt(room.room.id, {
    author: MINA,
    prompt: DEMO_PROMPTS.build,
    baseRevisionId: ex.id,
    selectedPartId: null,
    socketId: null,
  });
  console.log(`AI + Forma round trip: ${Date.now() - t0} ms`);
  if (res.kind === "clarify") {
    console.log(`AI asked a question instead of proposing: ${res.question}`);
    throw new Error("expected a proposal for the demo prompt");
  }
  const p = res.proposal;
  console.log(`Proposal: ${p.summary}`);
  console.log(`Operations (validated): ${p.operations.map((o) => o.type).join(", ")}`);
  console.log(`Fit: ${p.fitStatus}`);
  for (const pair of p.fit?.pairs.filter((x) => x.status !== "clear") ?? []) console.log(`  ${pair.status}: ${pair.message}`);
  const rev = service.applyProposal(p.id, MINA);
  if (!rev.glbUrl || rev.parts.length === 0) throw new Error("applied revision has no geometry");
  const glb = service.readFile(room.room.id, rev.id, "model.glb");
  console.log(`Applied r${rev.number}: ${rev.parts.length} parts, GLB ${glb?.byteLength} bytes, all watertight: ${rev.parts.every((s) => s.watertight)}`);
  const stl = await service.exportRevision(room.room.id, rev.id, "stl");
  console.log(`STL export: ${stl.filename} (${stl.bytes.byteLength} bytes)`);
  console.log("PASS: live AI request produced validated operations, Forma geometry, a committed revision and an export.");
} catch (e) {
  code = 1;
  const err = e as { code?: string; message?: string };
  console.log(`FAIL: ${err.code ?? "error"}: ${err.message ?? String(e)}`);
} finally {
  await ctx.close();
  tmp.cleanup();
}
process.exit(code);
