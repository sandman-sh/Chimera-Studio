// GLB -> per-part geometry in scene space (Z-up millimetres). The only place GLB_TO_SCENE is applied.
import { useEffect, useState } from "react";
import { BufferGeometry, EdgesGeometry, Matrix4, type Mesh, type Object3D } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { GLB_TO_SCENE } from "../../shared/units.ts";
import { partIdFromFormaName } from "../../shared/scene.ts";

export type PartGeometry = { partId: string; geometry: BufferGeometry; edges: EdgesGeometry };
export type LoadedModel = { url: string; parts: PartGeometry[] };

const cache = new Map<string, Promise<LoadedModel>>();
const loader = new GLTFLoader();

export const GLB_MATRIX = new Matrix4()
  .makeRotationX(GLB_TO_SCENE.rotationX)
  .multiply(new Matrix4().makeScale(GLB_TO_SCENE.scale, GLB_TO_SCENE.scale, GLB_TO_SCENE.scale));

function partIdOf(obj: Object3D | null): string | null {
  for (let o = obj; o; o = o.parent) {
    const id = partIdFromFormaName(o.name);
    if (id) return id;
  }
  return null;
}

export function loadModel(url: string): Promise<LoadedModel> {
  let p = cache.get(url);
  if (!p) {
    p = loader.loadAsync(url).then((gltf) => {
      gltf.scene.updateMatrixWorld(true);
      const parts: PartGeometry[] = [];
      gltf.scene.traverse((obj) => {
        const mesh = obj as Mesh;
        if (!mesh.isMesh) return;
        const partId = partIdOf(mesh);
        if (!partId) return;
        const geometry = (mesh.geometry as BufferGeometry).clone();
        geometry.applyMatrix4(mesh.matrixWorld).applyMatrix4(GLB_MATRIX);
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        parts.push({ partId, geometry, edges: new EdgesGeometry(geometry, 28) });
      });
      return { url, parts };
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

/** Loads a GLB; keeps showing the previous model until the new one is ready (no flicker between revisions). */
export function useModel(url: string | null): LoadedModel | null {
  const [model, setModel] = useState<LoadedModel | null>(null);
  useEffect(() => {
    let alive = true;
    if (!url) {
      setModel(null);
      return;
    }
    loadModel(url)
      .then((m) => alive && setModel(m))
      .catch(() => alive && setModel(null));
    return () => {
      alive = false;
    };
  }, [url]);
  return url ? model : null;
}
