import { useEffect, useMemo, useRef } from "react";
import { type ThreeEvent, useFrame } from "@react-three/fiber";
import { Html, Outlines } from "@react-three/drei";
import { labelLayer } from "./labels.ts";
import { Color, DoubleSide, type LineBasicMaterial, type MeshStandardMaterial } from "three";
import type { FitReport } from "../../shared/fit.ts";
import type { Scene } from "../../shared/scene.ts";
import { select } from "../actions.ts";
import { useStore } from "../store.ts";
import { useModel } from "./glb.ts";
import { easeOut, reducedMotion } from "./motion.ts";

const PART_COLOR = "#cdcad4";
const EDGE_COLOR = "#26242d";
const VIOLET = "#B59AF5";
const EMBER = "#F27D77";
const GLOW = new Color("#B59AF5");
const GLOW_MS = 650;

/** Committed revision: solid neutral parts with crisp edges. Picking resolves to the stable part ID. */
export function CommittedModel({ url, scene, fit }: { url: string | null; scene: Scene; fit: FitReport | null }) {
  const model = useModel(url);
  const selected = useStore((s) => s.selectedPartId);
  const hidden = useStore((s) => s.hidden);
  const preview = useStore((s) => s.preview);
  const presence = useStore((s) => s.presence);
  const me = useStore((s) => s.me.id);
  const blocked = useMemo(() => new Set(fit?.pairs.filter((p) => p.status === "blocked").map((p) => p.partId)), [fit]);
  const teammateSel = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of presence) if (p.clientId !== me && p.selectedPartId) m.set(p.selectedPartId, p.color);
    return m;
  }, [presence, me]);
  const live = new Set(scene.parts.map((p) => p.id));
  const changing = new Set([...(preview?.touched.parts ?? []), ...(preview?.touched.removed ?? [])]);

  // When a new revision's model arrives, parts that changed glow violet and fade back to neutral (state indication).
  const materials = useRef(new Map<string, MeshStandardMaterial>());
  const prevScene = useRef<Scene | null>(null);
  const glow = useRef<{ ids: Set<string>; start: number } | null>(null);
  useEffect(() => {
    if (!model) return;
    const before = prevScene.current;
    prevScene.current = scene;
    if (!before || reducedMotion()) return;
    const old = new Map(before.parts.map((p) => [p.id, JSON.stringify(p)]));
    const ids = new Set(scene.parts.filter((p) => old.get(p.id) !== JSON.stringify(p)).map((p) => p.id));
    if (ids.size) glow.current = { ids, start: performance.now() };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);
  useFrame(() => {
    const g = glow.current;
    if (!g) return;
    const t = (performance.now() - g.start) / GLOW_MS;
    const k = t >= 1 ? 0 : 0.55 * (1 - easeOut(t));
    for (const id of g.ids) {
      const m = materials.current.get(id);
      if (m) {
        m.emissive.copy(GLOW);
        m.emissiveIntensity = k;
      }
    }
    if (t >= 1) glow.current = null;
  });

  if (!model) return null;
  return (
    <group>
      {model.parts
        .filter((p) => live.has(p.partId) && !hidden[p.partId])
        .map((p) => {
          const isSel = p.partId === selected;
          const fading = changing.has(p.partId);
          const edge = blocked.has(p.partId) && !preview ? EMBER : isSel ? VIOLET : teammateSel.get(p.partId) ?? EDGE_COLOR;
          return (
            <group key={p.partId}>
              <mesh
                geometry={p.geometry}
                name={`part:${p.partId}`}
                userData={{ partId: p.partId }}
                onClick={(e: ThreeEvent<MouseEvent>) => {
                  e.stopPropagation();
                  select(p.partId);
                }}
                onPointerOver={(e) => {
                  e.stopPropagation();
                  document.body.style.cursor = "pointer";
                }}
                onPointerOut={() => {
                  document.body.style.cursor = "";
                }}
              >
                <meshStandardMaterial
                  ref={(m: MeshStandardMaterial | null) => {
                    if (m) materials.current.set(p.partId, m);
                    else materials.current.delete(p.partId);
                  }}
                  color={PART_COLOR}
                  roughness={0.62}
                  metalness={0.04}
                  transparent={fading}
                  opacity={fading ? 0.45 : 1}
                  depthWrite={!fading}
                  polygonOffset
                  polygonOffsetFactor={1}
                  polygonOffsetUnits={1}
                />
                {isSel && <Outlines thickness={2.5} color={VIOLET} screenspace />}
              </mesh>
              <lineSegments geometry={p.edges}>
                <lineBasicMaterial color={edge} transparent={fading} opacity={fading ? 0.5 : 1} />
              </lineSegments>
            </group>
          );
        })}
    </group>
  );
}

/** Proposed edit: violet wireframe + translucent fill for the parts it adds or changes, with a Preview label. */
export function PreviewModel() {
  const preview = useStore((s) => s.preview);
  const stale = useStore((s) => s.previewStaleBy);
  const model = useModel(preview?.glbUrl ?? null);
  // Proposed edges hum faintly, like current through a wire, so a preview never reads as committed geometry.
  const edgeMats = useRef(new Set<LineBasicMaterial>());
  useFrame(({ clock }) => {
    if (reducedMotion()) return;
    const o = 0.72 + 0.23 * (0.5 + 0.5 * Math.sin(clock.elapsedTime * 3.2));
    for (const m of edgeMats.current) m.opacity = o;
  });
  if (!preview || !model) return null;
  const touched = new Set(preview.touched.parts);
  const parts = model.parts.filter((p) => touched.has(p.partId));
  const labelAt = parts.length
    ? parts.reduce((best, p) => (p.geometry.boundingBox!.max.z > best.geometry.boundingBox!.max.z ? p : best), parts[0])
    : null;
  const color = stale ? "#A5A2B3" : VIOLET;
  return (
    <group>
      {parts.map((p) => (
        <group key={p.partId}>
          <mesh geometry={p.geometry} raycast={() => null} renderOrder={2}>
            <meshBasicMaterial color={color} transparent opacity={0.16} depthWrite={false} side={DoubleSide} />
          </mesh>
          <mesh geometry={p.geometry} raycast={() => null} renderOrder={3}>
            <meshBasicMaterial color={color} wireframe transparent opacity={0.5} depthWrite={false} />
          </mesh>
          <lineSegments geometry={p.edges} renderOrder={4}>
            <lineBasicMaterial
              ref={(m: LineBasicMaterial | null) => {
                if (!m) return;
                edgeMats.current.add(m);
                return () => {
                  edgeMats.current.delete(m);
                };
              }}
              color={color}
              transparent
              opacity={0.95}
              depthTest={false}
            />
          </lineSegments>
        </group>
      ))}
      {labelAt && (
        <Html portal={labelLayer}
          position={[
            (labelAt.geometry.boundingBox!.min.x + labelAt.geometry.boundingBox!.max.x) / 2,
            (labelAt.geometry.boundingBox!.min.y + labelAt.geometry.boundingBox!.max.y) / 2,
            labelAt.geometry.boundingBox!.max.z + 16,
          ]}
          center
          zIndexRange={[45, 0]}
        >
          <div className={`tag tag-preview${stale ? " is-stale" : ""}`}>{stale ? "Stale preview" : "Preview"}</div>
        </Html>
      )}
    </group>
  );
}

/** Comparison: an earlier revision as faint outlines over the current model. */
export function CompareModel() {
  const compare = useStore((s) => s.compare);
  const model = useModel(compare?.glbUrl ?? null);
  if (!compare || !model) return null;
  return (
    <group>
      {model.parts.map((p) => (
        <lineSegments key={p.partId} geometry={p.edges} renderOrder={5}>
          <lineBasicMaterial color="#ECEAF2" transparent opacity={0.35} depthTest={false} />
        </lineSegments>
      ))}
    </group>
  );
}
