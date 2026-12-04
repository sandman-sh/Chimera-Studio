import { useEffect, useRef } from "react";
import { useThree } from "@react-three/fiber";
import { OrbitControls, OrthographicCamera, PerspectiveCamera } from "@react-three/drei";
import { type OrthographicCamera as OrthoCam, type PerspectiveCamera as PerspCam, Vector3 } from "three";
import type { OrbitControls as OrbitImpl } from "three-stdlib";
import { type BBox, sceneBBox, unionBBox } from "../../shared/scene.ts";
import { get, useStore } from "../store.ts";

/** Scene (Z-up mm) -> three (Y-up): (x, y, z) -> (x, z, -y). */
export function toThree(v: { x: number; y: number; z: number }) {
  return new Vector3(v.x, v.z, -v.y);
}

const DEFAULT_BOX: BBox = { min: { x: -60, y: -40, z: 0 }, max: { x: 60, y: 40, z: 30 } };
const PERSP_DIR = new Vector3(0.75, 0.9, 1.35).normalize(); // front-right, above

function currentBounds(): BBox {
  const s = get();
  const boxes: BBox[] = [];
  const a = s.current ? sceneBBox(s.current.scene) : null;
  const b = s.preview ? sceneBBox(s.preview.scene) : null;
  if (a) boxes.push(a);
  if (b) boxes.push(b);
  return boxes.length ? unionBBox(boxes) : DEFAULT_BOX;
}

export function CameraRig() {
  const view = useStore((s) => s.view);
  const request = useStore((s) => s.camera);
  const controls = useRef<OrbitImpl | null>(null);
  const persp = useRef<PerspCam>(null);
  const top = useRef<OrthoCam>(null);
  const front = useRef<OrthoCam>(null);
  const size = useThree((s) => s.size);
  const lastBox = useRef<BBox | null>(null);

  const frame = (box: BBox) => {
    lastBox.current = box;
    const c = controls.current;
    const centre = toThree({ x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 });
    const r = Math.max(8, 0.5 * Math.hypot(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z));
    if (view === "perspective" && persp.current) {
      const cam = persp.current;
      const fov = (cam.fov * Math.PI) / 180;
      const aspect = Math.max(0.4, size.width / Math.max(1, size.height));
      const dist = (r / Math.sin(fov / 2)) * (aspect < 1 ? 1.15 / aspect : 1.1);
      cam.position.copy(centre).addScaledVector(PERSP_DIR, dist);
      cam.near = Math.max(0.5, dist / 200);
      cam.far = dist * 20;
      cam.updateProjectionMatrix();
    } else {
      const cam = view === "top" ? top.current : front.current;
      if (!cam) return;
      const offset = view === "top" ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
      cam.position.copy(centre).addScaledVector(offset, r * 6 + 200);
      cam.zoom = Math.min(size.width, size.height) / (2.3 * r);
      cam.near = 0.1;
      cam.far = r * 20 + 2000;
      cam.updateProjectionMatrix();
    }
    if (c) {
      c.target.copy(centre);
      c.update();
    }
  };

  // View changes re-frame the last box (or the whole scene).
  useEffect(() => {
    const id = requestAnimationFrame(() => frame(lastBox.current ?? currentBounds()));
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  useEffect(() => {
    if (!request) return;
    const id = requestAnimationFrame(() => {
      if (request.kind === "focus" && request.bbox) frame(request.bbox);
      else frame(currentBounds());
    });
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.nonce]);

  return (
    <>
      <PerspectiveCamera ref={persp} makeDefault={view === "perspective"} fov={38} position={[160, 170, 260]} />
      <OrthographicCamera ref={top} makeDefault={view === "top"} up={[0, 0, -1]} position={[0, 600, 0]} zoom={3} />
      <OrthographicCamera ref={front} makeDefault={view === "front"} position={[0, 0, 600]} zoom={3} />
      <OrbitControls
        key={view}
        ref={controls as never}
        makeDefault
        enableRotate={view === "perspective"}
        enableDamping={false}
        screenSpacePanning
        zoomToCursor
      />
    </>
  );
}
