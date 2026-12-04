import { useLayoutEffect, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { ContactShadows, Grid } from "@react-three/drei";
import { sceneBBox } from "../../shared/scene.ts";
import { compareWith, loadExample, select } from "../actions.ts";
import { requestCamera, set, useStore, type ViewMode } from "../store.ts";
import { AxisGizmo } from "./AxisGizmo.tsx";
import { CameraRig } from "./CameraRig.tsx";
import { CommittedModel, CompareModel, PreviewModel } from "./Models.tsx";
import { Collisions, References } from "./Ghosts.tsx";
import { Icon } from "../components/Icon.tsx";
import { GhostMascot } from "../components/Logo.tsx";
import { labelLayer } from "./labels.ts";
import { DemoTour } from "../components/DemoTour.tsx";
import { EXAMPLES } from "../../shared/example.ts";

const VIEWS: { id: ViewMode; label: string }[] = [
  { id: "perspective", label: "Perspective" },
  { id: "top", label: "Top" },
  { id: "front", label: "Front" },
];

const STAGES = {
  planning: { icon: "crystal", text: "Planning edit…" },
  building: { icon: "bolt", text: "Building geometry…" },
  checking: { icon: "ghost", text: "Checking fit…" },
} as const;

export function Viewport() {
  const current = useStore((s) => s.current);
  const preview = useStore((s) => s.preview);
  const compare = useStore((s) => s.compare);
  const teammate = useStore((s) => s.teammate);
  const stage = useStore((s) => s.stage);
  const busy = useStore((s) => s.busy);
  const flash = useStore((s) => s.flash);
  const emptyDismissed = useStore((s) => s.emptyDismissed);
  if (!current) return <div className="viewport" />;

  const scene = current.scene;
  // References and fit shown follow the preview while one is open, so the check you see matches what you'd apply.
  const shownScene = preview ? preview.scene : scene;
  const fit = preview ? preview.fit : current.fit;
  const bounds = sceneBBox(shownScene);
  const floorZ = Math.min(0, bounds?.min.z ?? 0);
  const span = bounds ? Math.max(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y) : 120;
  const empty = scene.parts.length === 0 && scene.references.length === 0 && !preview;
  const stageInfo = busy && stage && stage in STAGES ? STAGES[stage as keyof typeof STAGES] : null;

  return (
    <div className="viewport" data-testid="viewport">
      <div className="vp-sky" aria-hidden="true">
        <div className="vp-moon" />
        <div className="vp-fog" />
      </div>
      <Canvas
        dpr={[1, 2]}
        gl={{ antialias: true, preserveDrawingBuffer: true, alpha: true }}
        onPointerMissed={(e) => {
          if (e.type === "click") select(null);
        }}
        aria-label="3D viewport"
      >
        {/* Neutral studio light for the models; the night lives in the backdrop, not on the parts. */}
        <hemisphereLight args={["#f4f2fa", "#2a2833", 0.75]} />
        <ambientLight intensity={0.25} />
        <directionalLight position={[220, 420, 260]} intensity={1.9} />
        <directionalLight position={[-300, 180, -160]} intensity={0.55} />
        <directionalLight position={[0, 120, -400]} intensity={0.35} color="#c9b8ff" />
        <CameraRig />
        <Grid
          position={[0, floorZ - 0.02, 0]}
          cellSize={10}
          sectionSize={50}
          cellThickness={0.6}
          sectionThickness={1}
          cellColor="#25222f"
          sectionColor="#3e3558"
          infiniteGrid
          fadeDistance={900}
          fadeStrength={1.4}
        />
        {scene.parts.length > 0 && (
          <ContactShadows
            position={[0, floorZ + 0.01, 0]}
            scale={span * 2 + 80}
            far={60}
            blur={2.4}
            opacity={0.55}
            resolution={512}
            color="#05040a"
          />
        )}
        <group rotation-x={-Math.PI / 2}>
          <CommittedModel url={current.glbUrl} scene={scene} fit={preview ? null : current.fit} />
          <PreviewModel />
          <CompareModel />
          <References scene={shownScene} fit={fit} />
          <Collisions fit={fit} />
        </group>
        <AxisGizmo />
      </Canvas>
      <div className="label-layer" ref={labelLayer as React.RefObject<HTMLDivElement>} />
      {flash && <div key={flash.nonce} className={`vp-flash vp-flash-${flash.kind}`} aria-hidden="true" />}

      <div className="vp-toolbar" role="toolbar" aria-label="Camera">
        <ViewSwitcher />
        <button type="button" className="icon-btn" onClick={() => requestCamera("fit")} title="Fit to view" aria-label="Fit to view">
          <Icon name="fit" />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => {
            set({ view: "perspective" });
            requestCamera("reset");
          }}
          title="Reset camera"
          aria-label="Reset camera"
        >
          <Icon name="reset" />
        </button>
      </div>

      <div className="vp-banners" aria-live="polite">
        {stageInfo && (
          <div className="banner banner-progress" role="status">
            <span className="cauldron" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span key={stage} className="stage-text">
              <Icon name={stageInfo.icon} />
              {stageInfo.text}
            </span>
          </div>
        )}
        {teammate && (
          <div className="banner banner-teammate" role="status">
            <Icon name="user" /> {teammate.name} applied r{teammate.number}: {teammate.summary}
          </div>
        )}
        {compare && (
          <div className="banner banner-compare">
            <Icon name="compare" /> Comparing with r{compare.number} (faint outline)
            <button type="button" className="link-btn" onClick={() => void compareWith(null)}>
              Exit comparison
            </button>
          </div>
        )}
      </div>

      {!empty && <DemoTour />}

      {empty && !emptyDismissed && (
        <div className="empty-state">
          <div className="empty-card">
            <GhostMascot size={64} />
            <h2>The slab is empty</h2>
            <p>
              Start with a real object. Its exact size becomes a violet ghost; the space its cable needs becomes a green ghost that must stay empty.
              Then design a part around them.
            </p>
            <div className="example-choices">
              <button type="button" className="example-choice is-primary" onClick={() => void loadExample("usb-hub")} disabled={busy !== null} data-testid="example-usb-hub">
                <span className="example-tag">Recommended · desk mount</span>
                <strong><Icon name="bolt" /> Open USB hub example</strong>
                <span>{EXAMPLES["usb-hub"].blurb}</span>
              </button>
              <button type="button" className="example-choice" onClick={() => void loadExample("shelf-bracket")} disabled={busy !== null} data-testid="example-shelf-bracket">
                <span className="example-tag">Wall shelf · tool access</span>
                <strong><Icon name="ghost" /> Shelf bracket</strong>
                <span>{EXAMPLES["shelf-bracket"].blurb}</span>
              </button>
              <button type="button" className="example-choice" onClick={() => void loadExample("dev-board")} disabled={busy !== null} data-testid="example-dev-board">
                <span className="example-tag">Electronics</span>
                <strong><Icon name="ghost" /> Dev board cradle</strong>
                <span>{EXAMPLES["dev-board"].blurb}</span>
              </button>
            </div>
            <button type="button" className="btn btn-ghost" onClick={() => set({ emptyDismissed: true, drawer: "tree" })}>
              Start from scratch with your own dimensions
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Segmented view control with a sliding underline. Moves with transform only. */
function ViewSwitcher() {
  const view = useStore((s) => s.view);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [bar, setBar] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = refs.current[view];
      if (el) setBar({ x: el.offsetLeft, w: el.offsetWidth });
    };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [view]);
  return (
    <div className="seg seg-slide" role="group" aria-label="View">
      {VIEWS.map((v) => (
        <button
          key={v.id}
          ref={(el) => {
            refs.current[v.id] = el;
          }}
          type="button"
          aria-pressed={view === v.id}
          onClick={() => set({ view: v.id })}
        >
          {v.label}
        </button>
      ))}
      {bar && <span className="seg-bar" aria-hidden="true" style={{ transform: `translateX(${bar.x}px) scaleX(${bar.w / 100})` }} />}
    </div>
  );
}
