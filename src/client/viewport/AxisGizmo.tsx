import { useMemo } from "react";
import { GizmoHelper } from "@react-three/drei";
import { BufferGeometry, CanvasTexture, Float32BufferAttribute, SRGBColorSpace } from "three";

function labelTexture(text: string, color: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = color;
  g.font = "600 40px Inter, system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, 32, 34);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

const AXES = [
  { label: "X", dir: [1, 0, 0], color: "#F27D77" },
  { label: "Y", dir: [0, 1, 0], color: "#82C9A0" },
  { label: "Z", dir: [0, 0, 1], color: "#7FB8F0" },
] as const;

/** Scene axes (Z-up) drawn in the corner, following the camera. */
export function AxisGizmo() {
  const items = useMemo(
    () =>
      AXES.map((a) => {
        const g = new BufferGeometry();
        g.setAttribute("position", new Float32BufferAttribute([0, 0, 0, a.dir[0] * 36, a.dir[1] * 36, a.dir[2] * 36], 3));
        return { ...a, geom: g, tex: labelTexture(a.label, a.color) };
      }),
    [],
  );
  return (
    <GizmoHelper alignment="bottom-right" margin={[60, 60]}>
      <group rotation-x={-Math.PI / 2} scale={1}>
        {items.map((a) => (
          <group key={a.label}>
            <lineSegments geometry={a.geom}>
              <lineBasicMaterial color={a.color} linewidth={2} />
            </lineSegments>
            <sprite position={[a.dir[0] * 46, a.dir[1] * 46, a.dir[2] * 46]} scale={[18, 18, 1]}>
              <spriteMaterial map={a.tex} depthTest={false} />
            </sprite>
          </group>
        ))}
      </group>
    </GizmoHelper>
  );
}
