import { useState } from "react";
import { LIMITS, type Operation } from "../../shared/operations.ts";
import { type Axis, type ReferenceKind, type Scene, describeShape, mm, referenceBBox } from "../../shared/scene.ts";
import { commitEdit, select } from "../actions.ts";
import { canEdit, set, useStore } from "../store.ts";
import { Icon } from "./Icon.tsx";
import { NumberField, parse } from "./NumberField.tsx";

export function SceneTree() {
  const current = useStore((s) => s.current);
  const preview = useStore((s) => s.preview);
  const selectedPart = useStore((s) => s.selectedPartId);
  const selectedRef = useStore((s) => s.selectedRefId);
  const hidden = useStore((s) => s.hidden);
  const presence = useStore((s) => s.presence);
  const me = useStore((s) => s.me.id);
  const [adding, setAdding] = useState<null | "part" | "reference">(null);
  if (!current) return null;
  const scene = current.scene;
  const toggle = (id: string) => set((s) => ({ hidden: { ...s.hidden, [id]: !s.hidden[id] } }));
  const others = (partId: string) => presence.filter((p) => p.clientId !== me && p.selectedPartId === partId);
  const previewNew = preview ? preview.scene.parts.filter((p) => !scene.parts.some((q) => q.id === p.id)) : [];

  return (
    <nav className="panel tree" aria-label="Scene tree">
      <section>
        <div className="panel-head">
          <h2><Icon name="box" /> Parts</h2>
          <span className="count mono">{scene.parts.length}</span>
          <button type="button" className="icon-btn" aria-label="Add part" title="Add part" onClick={() => setAdding(adding === "part" ? null : "part")}>
            <Icon name="plus" />
          </button>
        </div>
        {adding === "part" && <AddPartForm onDone={() => setAdding(null)} />}
        <ul className="rows" role="list">
          {scene.parts.length === 0 && previewNew.length === 0 && <li className="row-empty">No parts yet. Add one or describe it in the prompt.</li>}
          {scene.parts.map((p) => (
            <li key={p.id} className={`tree-row${selectedPart === p.id ? " is-selected" : ""}${hidden[p.id] ? " is-hidden" : ""}`}>
              <button
                type="button"
                className="vis"
                aria-pressed={!hidden[p.id]}
                aria-label={`${hidden[p.id] ? "Show" : "Hide"} ${p.name}`}
                onClick={() => toggle(p.id)}
              >
                <Icon name={hidden[p.id] ? "eyeOff" : "eye"} />
              </button>
              <button
                type="button"
                className="row-main"
                aria-current={selectedPart === p.id ? "true" : undefined}
                data-testid={`tree-part-${p.name}`}
                onClick={() => select(selectedPart === p.id ? null : p.id)}
              >
                <Icon name={shapeIcon(p.shape.kind)} />
                <span className="row-name">{p.name}</span>
                <span className="row-meta mono">{describeShape(p.shape).replace(/^box |^cylinder /, "")}</span>
              </button>
              {others(p.id).map((o) => (
                <span key={o.clientId} className="peer-dot" style={{ background: o.color }} title={`${o.name} has this selected`} />
              ))}
            </li>
          ))}
          {previewNew.map((p) => (
            <li key={p.id} className="tree-row is-preview">
              <span className="vis" aria-hidden="true" />
              <span className="row-main">
                <Icon name="box" />
                <span className="row-name">{p.name}</span>
                <span className="tag tag-preview small">Preview</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <div className="panel-head">
          <h2><Icon name="ghost" /> Reference volumes</h2>
          <span className="count mono">{scene.references.length}</span>
          <button type="button" className="icon-btn" aria-label="Add reference volume" title="Add reference volume" onClick={() => setAdding(adding === "reference" ? null : "reference")}>
            <Icon name="plus" />
          </button>
        </div>
        {adding === "reference" && <AddReferenceForm scene={scene} onDone={() => setAdding(null)} />}
        <ul className="rows" role="list">
          {scene.references.length === 0 && <li className="row-empty">Add the object you are fitting and the space it needs.</li>}
          {scene.references.map((r) => (
            <li key={r.id} className={`tree-row${selectedRef === r.id ? " is-selected" : ""}${hidden[r.id] ? " is-hidden" : ""}`}>
              <button type="button" className="vis" aria-pressed={!hidden[r.id]} aria-label={`${hidden[r.id] ? "Show" : "Hide"} ${r.name}`} onClick={() => toggle(r.id)}>
                <Icon name={hidden[r.id] ? "eyeOff" : "eye"} />
              </button>
              <button type="button" className="row-main" data-testid={`tree-ref-${r.name}`} onClick={() => select(null, selectedRef === r.id ? null : r.id)}>
                <Icon name="ghost" />
                <span className="row-name">{r.name}</span>
                <span className={`kind-chip ${r.kind}`}>{r.kind === "object" ? "Reference" : "Clearance"}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="hint">Hiding a volume only changes your view. Fit Lab always checks every volume.</p>
      </section>
    </nav>
  );
}

function shapeIcon(kind: Scene["parts"][number]["shape"]["kind"]) {
  return kind === "box" ? "box" : kind === "sphere" ? "sphere" : kind === "cone" ? "cone" : kind === "pipe" ? "pipe" : kind === "torus" ? "torus" : "cylinder";
}

function AddPartForm({ onDone }: { onDone: () => void }) {
  type Kind = "box" | "cylinder" | "sphere" | "cone" | "pipe" | "torus";
  const editable = useStore(canEdit);
  const [kind, setKind] = useState<Kind>("box");
  const [name, setName] = useState("Block");
  const [w, setW] = useState("40");
  const [d, setD] = useState("30");
  const [h, setH] = useState("20");
  const [r, setR] = useState("10");
  const [r2, setR2] = useState("5");
  const [axis, setAxis] = useState<Axis>("z");
  const [x, setX] = useState("0");
  const [y, setY] = useState("0");
  const [z, setZ] = useState("");
  const n = { w: parse(w), d: parse(d), h: parse(h), r: parse(r), r2: parse(r2) };
  const outer = kind === "torus" ? n.r + n.r2 : kind === "box" ? 0 : Math.max(n.r, n.r2);
  const zExtent = kind === "box" ? n.h : kind === "sphere" ? n.r * 2 : kind === "torus" ? (axis === "z" ? n.r2 * 2 : outer * 2) : axis === "z" ? n.h : outer * 2;
  const pos = { x: parse(x), y: parse(y), z: z.trim() === "" ? zExtent / 2 : parse(z) };
  const needed = kind === "box" ? [n.w, n.d, n.h] : kind === "sphere" ? [n.r] : kind === "cylinder" ? [n.r, n.h] : [n.r, n.r2, n.h];
  const relationOk = kind !== "pipe" || n.r2 < n.r;
  const torusOk = kind !== "torus" || n.r2 < n.r;
  const ok = !!name.trim() && needed.every((v) => Number.isFinite(v) && v >= LIMITS.minDim) && relationOk && torusOk && [pos.x, pos.y, pos.z].every(Number.isFinite);
  const submit = async () => {
    if (!ok) return;
    let op: Operation;
    if (kind === "box") op = { type: "add_box", key: "new", name: name.trim(), size: { width: n.w, depth: n.d, height: n.h }, position: pos };
    else if (kind === "cylinder") op = { type: "add_cylinder", key: "new", name: name.trim(), radius: n.r, height: n.h, axis, position: pos };
    else if (kind === "sphere") op = { type: "add_sphere", key: "new", name: name.trim(), radius: n.r, position: pos };
    else if (kind === "cone") op = { type: "add_cone", key: "new", name: name.trim(), bottomRadius: n.r, topRadius: n.r2, height: n.h, axis, position: pos };
    else if (kind === "pipe") op = { type: "add_pipe", key: "new", name: name.trim(), outerRadius: n.r, innerRadius: n.r2, height: n.h, axis, position: pos };
    else op = { type: "add_torus", key: "new", name: name.trim(), majorRadius: n.r, tubeRadius: n.r2, axis, position: pos };
    const done = await commitEdit([op]);
    if (done) onDone();
  };
  return (
    <form noValidate className="mini-form" onSubmit={(e) => (e.preventDefault(), void submit())} aria-label="Add part">
      <label className="text-field">
        <span>Primitive</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          <option value="box">Box / plate</option>
          <option value="cylinder">Solid cylinder</option>
          <option value="sphere">Sphere</option>
          <option value="cone">Cone / frustum</option>
          <option value="pipe">Hollow pipe</option>
          <option value="torus">Torus / ring</option>
        </select>
      </label>
      <label className="text-field">
        <span>Name</span>
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="grid3">
        {kind === "box" ? (
          <>
            <NumberField label="Width X" value={w} onChange={setW} min={LIMITS.minDim} />
            <NumberField label="Depth Y" value={d} onChange={setD} min={LIMITS.minDim} />
            <NumberField label="Height Z" value={h} onChange={setH} min={LIMITS.minDim} />
          </>
        ) : kind === "sphere" ? (
          <NumberField label="Radius" value={r} onChange={setR} min={LIMITS.minDim} />
        ) : (
          <>
            <NumberField label={kind === "cone" ? "Bottom radius" : kind === "pipe" ? "Outer radius" : kind === "torus" ? "Major radius" : "Radius"} value={r} onChange={setR} min={LIMITS.minDim} />
            {kind !== "cylinder" && <NumberField label={kind === "cone" ? "Top radius" : kind === "pipe" ? "Inner radius" : "Tube radius"} value={r2} onChange={setR2} min={LIMITS.minDim} />}
            {kind !== "torus" && <NumberField label="Length" value={h} onChange={setH} min={LIMITS.minDim} />}
            <label className="text-field">
              <span>Axis</span>
              <select value={axis} onChange={(e) => setAxis(e.target.value as Axis)}>
                <option value="z">Z (up)</option>
                <option value="x">X</option>
                <option value="y">Y</option>
              </select>
            </label>
          </>
        )}
      </div>
      {!relationOk && <p className="field-error">Inner radius must be smaller than outer radius.</p>}
      {!torusOk && <p className="field-error">Tube radius must be smaller than major radius.</p>}
      <div className="grid3">
        <NumberField label="Centre X" value={x} onChange={setX} />
        <NumberField label="Centre Y" value={y} onChange={setY} />
        <NumberField label="Centre Z" value={z} onChange={setZ} />
      </div>
      <p className="hint">Leave Centre Z empty to rest the primitive on the grid.</p>
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={!ok || !editable}><Icon name="bolt" /> Add part</button>
        <button type="button" className="btn btn-ghost" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}
type Side = "origin" | "+x" | "-x" | "+y" | "-y" | "+z";
const SIDES: { id: Side; label: string }[] = [
  { id: "+x", label: "Right of (+X)" },
  { id: "-x", label: "Left of (−X)" },
  { id: "+y", label: "Behind (+Y)" },
  { id: "-y", label: "In front of (−Y)" },
  { id: "+z", label: "On top of (+Z)" },
];

function AddReferenceForm({ scene, onDone }: { scene: Scene; onDone: () => void }) {
  const editable = useStore(canEdit);
  const first = scene.references[0];
  const [kind, setKind] = useState<ReferenceKind>(first ? "clearance" : "object");
  const [name, setName] = useState(first ? "Cable space" : "USB hub");
  const [w, setW] = useState(first ? "36" : "90");
  const [d, setD] = useState(first ? "24" : "34");
  const [h, setH] = useState(first ? "12" : "14");
  const [side, setSide] = useState<Side>(first ? "+x" : "origin");
  const [anchor, setAnchor] = useState(first?.id ?? "");
  const [req, setReq] = useState("0");
  const size = { width: parse(w), depth: parse(d), height: parse(h) };
  const reqValue = parse(req);
  const reqOk = kind === "object" || (Number.isFinite(reqValue) && reqValue >= 0 && reqValue <= 50);
  const ok = name.trim() && reqOk && [size.width, size.depth, size.height].every((v) => Number.isFinite(v) && v >= LIMITS.minDim);

  const position = () => {
    const a = scene.references.find((r) => r.id === anchor);
    if (side === "origin" || !a) return { x: 0, y: 0, z: size.height / 2 };
    const b = referenceBBox(a);
    const c = a.position;
    switch (side) {
      case "+x": return { x: b.max.x + size.width / 2, y: c.y, z: c.z };
      case "-x": return { x: b.min.x - size.width / 2, y: c.y, z: c.z };
      case "+y": return { x: c.x, y: b.max.y + size.depth / 2, z: c.z };
      case "-y": return { x: c.x, y: b.min.y - size.depth / 2, z: c.z };
      case "+z": return { x: c.x, y: c.y, z: b.max.z + size.height / 2 };
    }
  };
  const submit = async () => {
    if (!ok) return;
    const done = await commitEdit([{ type: "add_reference", key: "ref", name: name.trim(), kind, size, position: position(), requiredClearance: kind === "clearance" ? reqValue : null }]);
    if (done) onDone();
  };
  return (
    <form noValidate className="mini-form" onSubmit={(e) => (e.preventDefault(), void submit())} aria-label="Add reference volume">
      <div className="seg" role="group" aria-label="Kind">
        <button type="button" aria-pressed={kind === "object"} onClick={() => setKind("object")}>Reference object</button>
        <button type="button" aria-pressed={kind === "clearance"} onClick={() => setKind("clearance")}>Clearance volume</button>
      </div>
      <label className="text-field">
        <span>Name</span>
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} data-testid="ref-name" />
      </label>
      <div className="grid3">
        <NumberField label="Width X" value={w} onChange={setW} min={LIMITS.minDim} testId="ref-width" />
        <NumberField label="Depth Y" value={d} onChange={setD} min={LIMITS.minDim} testId="ref-depth" />
        <NumberField label="Height Z" value={h} onChange={setH} min={LIMITS.minDim} testId="ref-height" />
      </div>
      {kind === "clearance" && (
        <div className="req-field">
          <div className="grid3">
            <NumberField label="Required clearance" value={req} onChange={setReq} min={0} max={50} testId="ref-required-new" />
          </div>
          <p className="hint">Minimum gap parts must keep from this volume (0 = no overlap or contact). Separate from the 0.05 mm contact tolerance.</p>
          {!reqOk && <p className="field-error">Enter 0–50 mm.</p>}
        </div>
      )}
      <label className="text-field">
        <span>Placement</span>
        <select value={side} onChange={(e) => setSide(e.target.value as Side)}>
          <option value="origin">On the grid at the origin</option>
          {scene.references.length > 0 && SIDES.map((s) => <option key={s.id} value={s.id}>{s.label}…</option>)}
        </select>
      </label>
      {side !== "origin" && scene.references.length > 0 && (
        <label className="text-field">
          <span>Beside</span>
          <select value={anchor} onChange={(e) => setAnchor(e.target.value)}>
            {scene.references.map((r) => (
              <option key={r.id} value={r.id}>{r.name} ({mm(r.size.width)} × {mm(r.size.depth)} × {mm(r.size.height)} mm)</option>
            ))}
          </select>
        </label>
      )}
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={!ok || !editable}>Add reference</button>
        <button type="button" className="btn btn-ghost" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}
