import { useLayoutEffect, useMemo, useRef } from "react";
import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { reducedMotion } from "./motion.ts";
import { labelLayer } from "./labels.ts";
import { BoxGeometry, EdgesGeometry, type LineSegments, type MeshBasicMaterial } from "three";
import { type FitReport, isFailing } from "../../shared/fit.ts";
import { type ReferenceVolume, type Scene, mm } from "../../shared/scene.ts";
import { select } from "../actions.ts";
import { requestCamera, useStore } from "../store.ts";

const VIOLET = "#B59AF5";
const CLEAR = "#82C9A0";
const EMBER = "#F27D77";

/** Reference objects as violet ghosts; clearance volumes as tinted boxes with dashed edges. Visibility is local. */
export function References({ scene, fit }: { scene: Scene; fit: FitReport | null }) {
  const hidden = useStore((s) => s.hidden);
  const selectedRef = useStore((s) => s.selectedRefId);
  return (
    <group>
      {scene.references
        .filter((r) => !hidden[r.id])
        .map((r) => (
          <Ghost
            key={r.id}
            ref_={r}
            selected={selectedRef === r.id}
            blocked={!!fit?.pairs.some((p) => p.referenceId === r.id && isFailing(p))}
          />
        ))}
    </group>
  );
}

function Ghost({ ref_: r, selected, blocked }: { ref_: ReferenceVolume; selected: boolean; blocked: boolean }) {
  const geom = useMemo(() => new BoxGeometry(r.size.width, r.size.depth, r.size.height), [r.size.width, r.size.depth, r.size.height]);
  const edges = useMemo(() => new EdgesGeometry(geom), [geom]);
  const lines = useRef<LineSegments>(null);
  useLayoutEffect(() => {
    lines.current?.computeLineDistances();
  }, [edges]);
  const isObject = r.kind === "object";
  const tint = isObject ? VIOLET : CLEAR;
  const edgeColor = blocked && !isObject ? EMBER : tint;
  // Ghosts breathe very slowly: they are space, not solid parts. Each one is out of phase with the next.
  const fill = useRef<MeshBasicMaterial>(null);
  const base = isObject ? 0.13 : 0.1;
  const phase = useMemo(() => (r.id.length * 1.7) % 6.28, [r.id]);
  useFrame(({ clock }) => {
    if (!fill.current) return;
    fill.current.opacity = reducedMotion() ? base : base + 0.035 * Math.sin(clock.elapsedTime * 0.9 + phase);
  });
  return (
    <group position={[r.position.x, r.position.y, r.position.z]}>
      <mesh geometry={geom} raycast={() => null} renderOrder={1}>
        <meshBasicMaterial ref={fill} color={tint} transparent opacity={base} depthWrite={false} />
      </mesh>
      <lineSegments ref={lines} geometry={edges} renderOrder={1}>
        {isObject ? (
          <lineBasicMaterial color={edgeColor} transparent opacity={selected ? 1 : 0.7} />
        ) : (
          <lineDashedMaterial color={edgeColor} dashSize={3} gapSize={2.2} transparent opacity={selected ? 1 : 0.85} />
        )}
      </lineSegments>
      <Html portal={labelLayer} position={[0, 0, r.size.height / 2 + 4]} center zIndexRange={[20, 0]}>
        <button
          type="button"
          className={`tag ${isObject ? "tag-ref" : "tag-clear"}${blocked && !isObject ? " is-blocked" : ""}${selected ? " is-selected" : ""}`}
          onClick={() => select(null, r.id)}
          title={`${r.name}: ${mm(r.size.width)} × ${mm(r.size.depth)} × ${mm(r.size.height)} mm${(r.requiredClearance ?? 0) > 0 ? `, parts must keep ${mm(r.requiredClearance ?? 0)} mm away` : ""}`}
        >
          <span className="tag-kind">{isObject ? "Reference" : "Clearance"}</span> {r.name}
          {!isObject && (r.requiredClearance ?? 0) > 0 && <span className="tag-req">≥ {mm(r.requiredClearance ?? 0)} mm</span>}
        </button>
      </Html>
    </group>
  );
}

/** Blocked areas: the exact shared solid's bounds from Forma, outlined in ember with a plain explanation. */
export function Collisions({ fit }: { fit: FitReport | null }) {
  const blocked = fit?.pairs.filter((p) => p.status === "blocked" && p.overlap) ?? [];
  return (
    <group>
      {blocked.map((p) => {
        const b = p.overlap!.bbox;
        const size: [number, number, number] = [
          Math.max(0.2, b.max.x - b.min.x),
          Math.max(0.2, b.max.y - b.min.y),
          Math.max(0.2, b.max.z - b.min.z),
        ];
        const centre: [number, number, number] = [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2];
        return (
          <group key={`${p.partId}|${p.referenceId}`} position={centre}>
            <PulseFill size={size} />
            <lineSegments renderOrder={7}>
              <edgesGeometry args={[new BoxGeometry(...size)]} />
              <lineBasicMaterial color={EMBER} depthTest={false} />
            </lineSegments>
            <Html portal={labelLayer} position={[0, 0, size[2] / 2 + 3]} center zIndexRange={[40, 0]}>
              <button
                type="button"
                className="tag tag-collision"
                onClick={() => requestCamera("focus", grow(b, 12))}
                title="Focus the camera on the blocked area"
              >
                <span aria-hidden="true">✕</span> {p.partName} blocks {p.referenceName}
              </button>
            </Html>
          </group>
        );
      })}
    </group>
  );
}

/** The blocked region throbs gently so the eye finds it; static under reduced motion. */
function PulseFill({ size }: { size: [number, number, number] }) {
  const mat = useRef<MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (!mat.current) return;
    mat.current.opacity = reducedMotion() ? 0.55 : 0.42 + 0.22 * (0.5 + 0.5 * Math.sin(clock.elapsedTime * 3.4));
  });
  return (
    <mesh raycast={() => null} renderOrder={6}>
      <boxGeometry args={size} />
      <meshBasicMaterial ref={mat} color={EMBER} transparent opacity={0.55} depthTest={false} depthWrite={false} />
    </mesh>
  );
}

export function grow(b: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }, by: number) {
  return {
    min: { x: b.min.x - by, y: b.min.y - by, z: b.min.z - by },
    max: { x: b.max.x + by, y: b.max.y + by, z: b.max.z + by },
  };
}
