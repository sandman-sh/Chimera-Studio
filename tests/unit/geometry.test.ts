// Geometry boundary: scale/orientation at the GLB boundary, template compilation, strict failures, time limits.
import { afterAll, describe, expect, it } from "vitest";
import { Box3, type Mesh } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { applyOperations } from "../../src/shared/apply.ts";
import { type Scene, emptyScene, partIdFromFormaName } from "../../src/shared/scene.ts";
import { glbPointToScene } from "../../src/shared/units.ts";
import { GLB_MATRIX } from "../../src/client/viewport/glb.ts";
import { compileParts, num, scriptText } from "../../src/server/geometry/compile.ts";
import { GeometryEngine } from "../../src/server/geometry/engine.ts";
import { glbInfo, stlBounds, threeMfInfo } from "../helpers.ts";

const geo = new GeometryEngine();
afterAll(() => geo.close());

/**
 * Known-size asymmetric fixture. A 40 × 20 × 10 mm slab with a 10 × 5 × 30 mm post at its left (-X), back (+Y)
 * corner. A mirrored, swapped or metre-scaled pipeline puts the post somewhere else or at the wrong size.
 */
function asymmetricScene(): Scene {
  return applyOperations(emptyScene(), [
    { type: "add_box", key: "slab", name: "Slab", size: { width: 40, depth: 20, height: 10 }, position: { x: 20, y: 10, z: 5 } },
    { type: "add_box", key: "post", name: "Post", size: { width: 10, depth: 5, height: 30 }, position: { x: 5, y: 17.5, z: 15 } },
  ]).scene;
}

describe("scale and orientation fixture", () => {
  it("GLB nodes convert back to the exact scene millimetres through glbPointToScene", async () => {
    const scene = asymmetricScene();
    const out = await geo.build(scene);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const { nodes, json } = glbInfo(out.glb!);
    expect(json.asset.extras?.forma_yup).toBe(true);
    const byId = Object.fromEntries(nodes.map((n) => [partIdFromFormaName(n.name), n]));
    const [slab, post] = scene.parts;
    const toScene = (n: { min: number[]; max: number[] }) => {
      const a = glbPointToScene(n.min as [number, number, number]);
      const b = glbPointToScene(n.max as [number, number, number]);
      return { min: a.map((v, i) => Math.min(v, b[i])), max: a.map((v, i) => Math.max(v, b[i])) };
    };
    const s = toScene(byId[slab.id]);
    const p = toScene(byId[post.id]);
    expectClose(s.min, [0, 0, 0]);
    expectClose(s.max, [40, 20, 10]);
    expectClose(p.min, [0, 15, 0]);
    expectClose(p.max, [10, 20, 30]);
  });

  it("the viewport's GLB_MATRIX reproduces the same boxes through three.js GLTFLoader", async () => {
    const scene = asymmetricScene();
    const out = await geo.build(scene);
    if (!out.ok) throw new Error("build failed");
    const glb = out.glb!;
    const gltf = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer, "");
    gltf.scene.updateMatrixWorld(true);
    const boxes: Record<string, Box3> = {};
    gltf.scene.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      const g = m.geometry.clone().applyMatrix4(m.matrixWorld).applyMatrix4(GLB_MATRIX);
      g.computeBoundingBox();
      boxes[partIdFromFormaName(m.name)!] = g.boundingBox!;
    });
    const post = boxes[scene.parts[1].id];
    expectClose(post.min.toArray(), [0, 15, 0]);
    expectClose(post.max.toArray(), [10, 20, 30]);
  });

  it("STL is millimetres at 1:1 with the post at the back-left, and 3MF declares millimetres", async () => {
    const scene = asymmetricScene();
    const stl = await geo.export(scene, "stl", "fixture_body");
    const tmf = await geo.export(scene, "3mf", "fixture_body");
    if (!stl.ok || !tmf.ok) throw new Error("export failed");
    const b = stlBounds(stl.bytes);
    expect(stl.bytes.byteLength).toBe(b.expectedLength);
    expectClose(b.min, [0, 0, 0]);
    expectClose(b.max, [40, 20, 30]);
    const info = threeMfInfo(tmf.bytes);
    expect(info.unit).toBe("millimeter");
    expectClose(info.min, [0, 0, 0]);
    expectClose(info.max, [40, 20, 30]);
  });
});

describe("template compilation", () => {
  it("builds the expanded primitive palette through strict Forma templates", async () => {
    const scene = applyOperations(emptyScene(), [
      { type: "add_sphere", key: "sphere", name: "Sphere", radius: 8, position: { x: 0, y: 0, z: 8 } },
      { type: "add_cone", key: "cone", name: "Cone", bottomRadius: 9, topRadius: 2, height: 20, axis: "z", position: { x: 24, y: 0, z: 10 } },
      { type: "add_pipe", key: "pipe", name: "Pipe", outerRadius: 8, innerRadius: 5, height: 24, axis: "x", position: { x: 50, y: 0, z: 8 } },
      { type: "add_torus", key: "torus", name: "Ring", majorRadius: 12, tubeRadius: 3, axis: "y", position: { x: 82, y: 0, z: 15 } },
    ]).scene;
    const out = await geo.build(scene);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.parts).toHaveLength(4);
    expect(out.parts.every((p) => p.watertight && p.nonManifoldEdges === 0)).toBe(true);
    expect(glbInfo(out.glb!).nodes.map((n) => n.name)).toEqual(scene.parts.map((p) => `p_${p.id}`));
  });

  it("emits only app-owned statements; names never reach Forma", () => {
    const scene = applyOperations(emptyScene(), [
      { type: "add_box", key: "a", name: "x) | load(etc", size: { width: 10, depth: 10, height: 10 }, position: { x: 0, y: 0, z: 5 } },
    ]);
    // The schema already refuses such names; even if one slipped in, compile never interpolates names.
    const s = scene.scene;
    s.parts[0].name = 'evil") | load("/etc/passwd';
    const script = scriptText(s);
    expect(script).not.toContain("load");
    expect(script).not.toContain("passwd");
    for (const line of compileParts(s).map((x) => x.code)) {
      expect(line).toMatch(/^p_[a-z0-9_]+ = (box|cyl|p_[a-z0-9_]+ \| (bevel|cut))\(/);
    }
  });

  it("rejects non-finite numbers", () => {
    expect(() => num(Number.NaN)).toThrow();
    expect(() => num(Infinity)).toThrow();
    expect(num(-0)).toBe("0");
    expect(num(4.5)).toBe("4.5");
  });
});

describe("strict build failures", () => {
  it("names the failing step and returns no geometry", async () => {
    const scene = applyOperations(emptyScene(), [
      { type: "add_box", key: "w", name: "Wall", size: { width: 4, depth: 40, height: 10 }, position: { x: 0, y: 0, z: 5 } },
      { type: "cut_rect", target: "w", name: "Huge cut", size: { width: 20, depth: 60, height: 30 }, center: { x: 0, y: 0, z: 5 } },
    ]).scene;
    const out = await geo.build(scene);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error.code).toBe("geometry_failed");
    expect(out.error.stepLabel).toBe("Cut Huge cut in Wall");
    expect(out.error.partId).toBe(scene.parts[0].id);
  });

  it("stops a build that exceeds the time limit and recovers for the next job", async () => {
    const ops = Array.from({ length: 16 }, (_, i) => ({
      type: "cut_hole" as const,
      target: "plate",
      name: `Hole ${i}`,
      radius: 0.6,
      axis: "z" as const,
      center: { x: -70 + i * 9, y: 0, z: 0 },
      depth: null,
    }));
    const heavy = applyOperations(emptyScene(), [
      { type: "add_cylinder", key: "plate", name: "Plate", radius: 90, height: 4, axis: "z", position: { x: 0, y: 0, z: 2 } },
      { type: "edge_treatment", target: "plate", selector: "top", style: "round", size: 1.5 },
      ...ops.slice(0, 10),
    ]).scene;
    const timed = await geo.build(heavy, { timeoutMs: 1 });
    expect(timed.ok).toBe(false);
    if (!timed.ok) expect(timed.error.code).toBe("geometry_timeout");
    const next = await geo.build(asymmetricScene());
    expect(next.ok).toBe(true);
  });
});

function expectClose(actual: ArrayLike<number>, expected: number[], eps = 1e-3) {
  expect(Array.from(actual).length).toBe(expected.length);
  expected.forEach((v, i) => expect(Math.abs(actual[i] - v)).toBeLessThan(eps));
}
