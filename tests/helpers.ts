import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { applyOperations } from "../src/shared/apply.ts";
import { USB_HUB_EXAMPLE } from "../src/shared/example.ts";
import type { Operation } from "../src/shared/operations.ts";
import { type Scene, emptyScene } from "../src/shared/scene.ts";
import { mountPlan } from "../src/server/ai/fixture.ts";
import { FixtureProvider } from "../src/server/ai/fixture.ts";
import type { AiProvider } from "../src/server/ai/provider.ts";
import { Db } from "../src/server/db.ts";
import { FileStore } from "../src/server/files.ts";
import { GeometryEngine } from "../src/server/geometry/engine.ts";
import { RoomService } from "../src/server/rooms.ts";

export const MINA = { id: "c_mina000000", name: "Mina" };
export const THEO = { id: "c_theo000000", name: "Theo" };

export function tempDir(prefix = "chimera-test-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export function makeService(dir: string, ai: AiProvider = new FixtureProvider()) {
  const db = new Db(join(dir, "chimera.sqlite"));
  const geo = new GeometryEngine();
  const files = new FileStore(join(dir, "files"));
  const service = new RoomService({ db, geo, ai, files });
  return {
    service,
    db,
    geo,
    async close() {
      await geo.close();
      db.close();
    },
  };
}

/** The deterministic demo fixture: example references + fixture mount. */
export function demoMountScene(): Scene {
  const withRefs = applyOperations(emptyScene(), USB_HUB_EXAMPLE).scene;
  const plan = mountPlan(withRefs);
  return applyOperations(withRefs, plan.operations).scene;
}

export function apply(scene: Scene, ops: Operation[]): Scene {
  return applyOperations(scene, ops).scene;
}

export function partByName(scene: Scene, name: string) {
  const p = scene.parts.find((x) => x.name === name);
  if (!p) throw new Error(`no part ${name}`);
  return p;
}

export function refByName(scene: Scene, name: string) {
  const r = scene.references.find((x) => x.name === name);
  if (!r) throw new Error(`no reference ${name}`);
  return r;
}

/** Binary STL → triangle count and vertex bounds. */
export function stlBounds(bytes: Uint8Array) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint32(80, true);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const o = 84 + i * 50 + 12;
    for (let v = 0; v < 3; v++)
      for (let a = 0; a < 3; a++) {
        const x = dv.getFloat32(o + v * 12 + a * 4, true);
        min[a] = Math.min(min[a], x);
        max[a] = Math.max(max[a], x);
      }
  }
  return { triangles: n, expectedLength: 84 + n * 50, min, max };
}

/** Minimal ZIP reader for 3MF (stored or deflated entries). */
export function unzip(bytes: Uint8Array): Map<string, Buffer> {
  const buf = Buffer.from(bytes);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30);
    const comment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString();
    const lnl = buf.readUInt16LE(local + 26);
    const lel = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lnl + lel, local + 30 + lnl + lel + csize);
    out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

export function threeMfInfo(bytes: Uint8Array) {
  const files = unzip(bytes);
  const model = [...files.entries()].find(([k]) => k.endsWith(".model"))![1].toString();
  const unit = /<model[^>]*\bunit="([^"]+)"/.exec(model)?.[1] ?? null;
  const objects = [...model.matchAll(/<object ([^>]*)>/g)].map((m) => /name="([^"]*)"/.exec(m[1])?.[1] ?? `#${/id="(\d+)"/.exec(m[1])?.[1]}`);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const m of model.matchAll(/<vertex x="([-\d.e]+)" y="([-\d.e]+)" z="([-\d.e]+)"/g)) {
    [1, 2, 3].forEach((k, a) => {
      const v = Number(m[k]);
      min[a] = Math.min(min[a], v);
      max[a] = Math.max(max[a], v);
    });
  }
  const triangles = (model.match(/<triangle /g) ?? []).length;
  return { unit, objects, min, max, triangles };
}

/** GLB → JSON chunk + node names + per-mesh POSITION min/max (glTF space: Y-up metres). */
export function glbInfo(bytes: Uint8Array) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));
  // Forma instances identical meshes and places them with node TRS, so bounds must include the node transform.
  type Node = { name: string; mesh: number; translation?: number[]; scale?: number[]; rotation?: number[] };
  const nodes = (json.nodes as Node[]).map((n) => {
    const prim = json.meshes[n.mesh].primitives[0];
    const acc = json.accessors[prim.attributes.POSITION];
    const t = n.translation ?? [0, 0, 0];
    const s = n.scale ?? [1, 1, 1];
    const [qx, qy, qz, qw] = n.rotation ?? [0, 0, 0, 1];
    const rotate = (v: number[]) => {
      // v' = q v q*, expanded
      const ix = qw * v[0] + qy * v[2] - qz * v[1];
      const iy = qw * v[1] + qz * v[0] - qx * v[2];
      const iz = qw * v[2] + qx * v[1] - qy * v[0];
      const iw = -qx * v[0] - qy * v[1] - qz * v[2];
      return [ix * qw + iw * -qx + iy * -qz - iz * -qy, iy * qw + iw * -qy + iz * -qx - ix * -qz, iz * qw + iw * -qz + ix * -qy - iy * -qx];
    };
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let c = 0; c < 8; c++) {
      const corner = [0, 1, 2].map((a) => ((c >> a) & 1 ? acc.max[a] : acc.min[a]) * s[a]);
      const p = rotate(corner).map((v, a) => v + t[a]);
      p.forEach((v, a) => {
        min[a] = Math.min(min[a], v);
        max[a] = Math.max(max[a], v);
      });
    }
    return { name: n.name, min, max };
  });
  return { json, nodes };
}
