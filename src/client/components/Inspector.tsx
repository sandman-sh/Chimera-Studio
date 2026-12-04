import { useEffect, useMemo, useState } from "react";
import type { Operation } from "../../shared/operations.ts";
import {
  type EdgeSelector,
  type Part,
  type ReferenceVolume,
  findPart,
  findReference,
  mm,
  partBBox,
} from "../../shared/scene.ts";
import { FIT_TOLERANCE_MM, MAX_REQUIRED_CLEARANCE_MM } from "../../shared/fit.ts";
import { LIMITS } from "../../shared/operations.ts";
import { commitEdit, select } from "../actions.ts";
import { canEdit, requestCamera, useStore } from "../store.ts";
import { Icon } from "./Icon.tsx";
import { NumberField, fmt, inRange, parse, sameNum } from "./NumberField.tsx";

const RANGE_HINT = `Enter numbers in millimetres within range: sizes ${LIMITS.minDim}–${LIMITS.maxDim}, positions ±${LIMITS.maxCoord}, edges 0–${LIMITS.maxEdge}.`;

export function Inspector() {
  const current = useStore((s) => s.current);
  const partId = useStore((s) => s.selectedPartId);
  const refId = useStore((s) => s.selectedRefId);
  if (!current) return null;
  const part = partId ? findPart(current.scene, partId) : undefined;
  const ref = refId ? findReference(current.scene, refId) : undefined;
  return (
    <section className="inspector" aria-label="Inspector">
      <div className="panel-head">
        <h2><Icon name="sliders" /> Inspector</h2>
      </div>
      {part ? (
        <PartInspector key={part.id} part={part} />
      ) : ref ? (
        <RefInspector key={ref.id} refv={ref} />
      ) : (
        <p className="hint pad">Select a part or reference volume in the scene tree or viewport to edit its exact dimensions.</p>
      )}
    </section>
  );
}

type EdgeDraft = { style: "none" | "round" | "chamfer"; size: string };

type ResizeDimension = Extract<Operation, { type: "resize" }>["dimension"];
type DimField = { key: ResizeDimension; label: string; value: number; testId?: string };

function dimensionFields(part: Part): DimField[] {
  const s = part.shape;
  if (s.kind === "box") return [
    { key: "width", label: "Width X", value: s.size.width, testId: "insp-width" },
    { key: "depth", label: "Depth Y", value: s.size.depth, testId: "insp-depth" },
    { key: "height", label: "Height Z", value: s.size.height, testId: "insp-height" },
  ];
  if (s.kind === "sphere") return [{ key: "radius", label: "Radius", value: s.radius }];
  if (s.kind === "cylinder") return [
    { key: "radius", label: "Radius", value: s.radius },
    { key: "height", label: `Length ${s.axis.toUpperCase()}`, value: s.height, testId: "insp-height" },
  ];
  if (s.kind === "cone") return [
    { key: "bottomRadius", label: "Bottom radius", value: s.bottomRadius },
    { key: "topRadius", label: "Top radius", value: s.topRadius },
    { key: "height", label: `Length ${s.axis.toUpperCase()}`, value: s.height, testId: "insp-height" },
  ];
  if (s.kind === "pipe") return [
    { key: "outerRadius", label: "Outer radius", value: s.outerRadius },
    { key: "innerRadius", label: "Inner radius", value: s.innerRadius },
    { key: "height", label: `Length ${s.axis.toUpperCase()}`, value: s.height, testId: "insp-height" },
  ];
  return [
    { key: "majorRadius", label: "Major radius", value: s.majorRadius },
    { key: "tubeRadius", label: "Tube radius", value: s.tubeRadius },
  ];
}

function partIcon(kind: Part["shape"]["kind"]) {
  return kind === "box" ? "box" : kind === "sphere" ? "sphere" : kind === "cone" ? "cone" : kind === "pipe" ? "pipe" : kind === "torus" ? "torus" : "cylinder";
}

function PartInspector({ part }: { part: Part }) {
  const editable = useStore(canEdit);
  const shape = part.shape;
  const fields = useMemo(() => dimensionFields(part), [part]);
  const init = useMemo(
    () => ({
      name: part.name,
      dims: Object.fromEntries(fields.map((f) => [f.key, fmt(f.value)])) as Record<ResizeDimension, string>,
      x: fmt(part.position.x),
      y: fmt(part.position.y),
      z: fmt(part.position.z),
      edges: Object.fromEntries(
        (["vertical", "top", "bottom"] as EdgeSelector[]).map((sel) => {
          const e = part.edges.find((x) => x.selector === sel);
          return [sel, { style: e?.style ?? "none", size: e ? fmt(e.size) : "2" } as EdgeDraft];
        }),
      ) as Record<EdgeSelector, EdgeDraft>,
    }),
    [part, fields],
  );
  const [draft, setDraft] = useState(init);
  useEffect(() => setDraft(init), [init]);
  const upd = (k: "name" | "x" | "y" | "z") => (v: string) => setDraft((d) => ({ ...d, [k]: v }));

  const ops = useMemo((): Operation[] | null => {
    const out: Operation[] = [];
    if (draft.name.trim() && draft.name.trim() !== part.name) out.push({ type: "rename", target: part.id, name: draft.name.trim() });
    for (const field of fields) {
      const v = draft.dims[field.key];
      const was = init.dims[field.key];
      if (!sameNum(v, was)) {
        const n = parse(v);
        if (!inRange(n, LIMITS.minDim, LIMITS.maxDim)) return null;
        out.push({ type: "resize", target: part.id, dimension: field.key, value: n, anchor: "center" });
      }
    }
    if (!sameNum(draft.x, init.x) || !sameNum(draft.y, init.y) || !sameNum(draft.z, init.z)) {
      const p = { x: parse(draft.x), y: parse(draft.y), z: parse(draft.z) };
      if (![p.x, p.y, p.z].every((v) => inRange(v, -LIMITS.maxCoord, LIMITS.maxCoord))) return null;
      out.push({ type: "set_position", target: part.id, position: p });
    }
    for (const sel of ["vertical", "top", "bottom"] as EdgeSelector[]) {
      const a = draft.edges[sel];
      const b = init.edges[sel];
      if (a.style !== b.style || (a.style !== "none" && !sameNum(a.size, b.size))) {
        const n = parse(a.size);
        if (a.style !== "none" && !(inRange(n, 0, LIMITS.maxEdge) && n > 0)) return null;
        out.push({ type: "edge_treatment", target: part.id, selector: sel, style: a.style, size: a.style === "none" ? 0 : n });
      }
    }
    return out;
  }, [draft, init, part, fields]);

  const dirty = ops === null || ops.length > 0;
  const apply = () => {
    if (ops && ops.length) void commitEdit(ops);
  };
  const edgeSelectors: EdgeSelector[] = shape.kind === "box" ? ["vertical", "top", "bottom"] : shape.kind === "cylinder" && shape.axis === "z" ? ["top", "bottom"] : [];
  const bb = partBBox(part);
  const axis = "axis" in shape ? shape.axis : null;

  return (
    <form noValidate className="insp" onSubmit={(e) => (e.preventDefault(), apply())} aria-label={`Edit ${part.name}`}>
      <div className="insp-title">
        <Icon name={partIcon(shape.kind)} />
        <label className="text-field grow">
          <span className="sr-only">Part name</span>
          <input value={draft.name} maxLength={40} onChange={(e) => upd("name")(e.target.value)} data-testid="insp-name" />
        </label>
        <span className="id-chip mono" title="Stable part ID">{part.id}</span>
      </div>
      <fieldset>
        <legend>{shape.kind} dimensions</legend>
        <div className="grid3">
          {fields.map((field) => (
            <NumberField
              key={field.key}
              label={field.label}
              value={draft.dims[field.key]}
              onChange={(v) => setDraft((d) => ({ ...d, dims: { ...d.dims, [field.key]: v } }))}
              onEnter={apply}
              min={0.2}
              testId={field.testId}
            />
          ))}
          {axis && <div className="num-field static"><label>Axis</label><span className="mono">{axis.toUpperCase()}</span></div>}
        </div>
      </fieldset>
      <fieldset>
        <legend>Centre position</legend>
        <div className="grid3">
          <NumberField label="X" value={draft.x} onChange={upd("x")} onEnter={apply} testId="insp-x" />
          <NumberField label="Y" value={draft.y} onChange={upd("y")} onEnter={apply} testId="insp-y" />
          <NumberField label="Z" value={draft.z} onChange={upd("z")} onEnter={apply} testId="insp-z" />
        </div>
        <p className="hint mono">
          X {mm(bb.min.x)}…{mm(bb.max.x)} · Y {mm(bb.min.y)}…{mm(bb.max.y)} · Z {mm(bb.min.z)}…{mm(bb.max.z)}
        </p>
      </fieldset>
      {edgeSelectors.length > 0 && (
        <fieldset>
          <legend>Edges</legend>
          {edgeSelectors.map((sel) => (
            <div key={sel} className="edge-row">
              <span className="edge-label">{sel === "vertical" ? "Vertical" : sel === "top" ? "Top" : "Bottom"}</span>
              <select
                aria-label={`${sel} edges style`}
                value={draft.edges[sel].style}
                onChange={(e) => setDraft((d) => ({ ...d, edges: { ...d.edges, [sel]: { ...d.edges[sel], style: e.target.value as EdgeDraft["style"] } } }))}
              >
                <option value="none">Sharp</option>
                <option value="round">Round</option>
                <option value="chamfer">Chamfer</option>
              </select>
              <NumberField
                label="Size"
                value={draft.edges[sel].size}
                onChange={(v) => setDraft((d) => ({ ...d, edges: { ...d.edges, [sel]: { ...d.edges[sel], size: v } } }))}
                onEnter={apply}
                min={0}
              />
            </div>
          ))}
        </fieldset>
      )}
      {part.features.length > 0 && (
        <fieldset>
          <legend>Cuts</legend>
          <ul className="rows">
            {part.features.map((f) => (
              <li key={f.id} className="feature-row">
                <span>{f.name}</span>
                <span className="mono muted">
                  {f.kind === "hole" ? `Ø${mm(f.radius * 2)} ${f.depth === null ? "through" : `× ${mm(f.depth)}`}` : `${mm(f.size.width)} × ${mm(f.size.depth)} × ${mm(f.size.height)}`}
                </span>
                <button type="button" className="icon-btn" aria-label={`Remove ${f.name}`} disabled={!editable} onClick={() => void commitEdit([{ type: "remove_feature", target: part.id, feature: f.id }])}>
                  <Icon name="trash" />
                </button>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      <div className="row insp-actions">
        <button type="submit" className={`btn btn-primary${dirty && ops !== null ? " is-charged" : ""}`} disabled={!editable || !dirty || ops === null} data-testid="insp-apply">
          <Icon name="bolt" /> Apply changes
        </button>
        <button type="button" className="btn btn-ghost" disabled={!dirty} onClick={() => setDraft(init)}>Revert</button>
        <button type="button" className="icon-btn" title="Focus camera" aria-label="Focus camera on part" onClick={() => requestCamera("focus", grow(bb, 15))}>
          <Icon name="target" />
        </button>
        <button
          type="button"
          className="icon-btn danger"
          aria-label={`Delete ${part.name}`}
          title="Delete part"
          disabled={!editable}
          onClick={async () => {
            if (await commitEdit([{ type: "remove_part", target: part.id }])) select(null);
          }}
        >
          <Icon name="trash" />
        </button>
      </div>
      {ops === null && <p className="field-error" role="alert">{RANGE_HINT}</p>}
    </form>
  );
}
function RefInspector({ refv }: { refv: ReferenceVolume }) {
  const editable = useStore(canEdit);
  const init = useMemo(
    () => ({
      name: refv.name,
      kind: refv.kind,
      w: fmt(refv.size.width),
      d: fmt(refv.size.depth),
      h: fmt(refv.size.height),
      x: fmt(refv.position.x),
      y: fmt(refv.position.y),
      z: fmt(refv.position.z),
      req: fmt(refv.requiredClearance ?? 0),
    }),
    [refv],
  );
  const [draft, setDraft] = useState(init);
  useEffect(() => setDraft(init), [init]);
  const upd = (k: keyof typeof init) => (v: string) => setDraft((d) => ({ ...d, [k]: v }));
  const ops = useMemo((): Operation[] | null => {
    const out: Operation[] = [];
    if (draft.name.trim() && draft.name.trim() !== refv.name) out.push({ type: "rename", target: refv.id, name: draft.name.trim() });
    const sizeChanged = !sameNum(draft.w, init.w) || !sameNum(draft.d, init.d) || !sameNum(draft.h, init.h);
    const posChanged = !sameNum(draft.x, init.x) || !sameNum(draft.y, init.y) || !sameNum(draft.z, init.z);
    const size = { width: parse(draft.w), depth: parse(draft.d), height: parse(draft.h) };
    const pos = { x: parse(draft.x), y: parse(draft.y), z: parse(draft.z) };
    if (sizeChanged && ![size.width, size.depth, size.height].every((v) => inRange(v, LIMITS.minDim, LIMITS.maxDim))) return null;
    if (posChanged && ![pos.x, pos.y, pos.z].every((v) => inRange(v, -LIMITS.maxCoord, LIMITS.maxCoord))) return null;
    const reqChanged = draft.kind === "clearance" && !sameNum(draft.req, init.req);
    const req = parse(draft.req);
    if (reqChanged && !(Number.isFinite(req) && req >= 0 && req <= MAX_REQUIRED_CLEARANCE_MM)) return null;
    if (sizeChanged || posChanged || draft.kind !== init.kind || reqChanged) {
      out.push({
        type: "edit_reference",
        target: refv.id,
        size: sizeChanged ? size : null,
        position: posChanged ? pos : null,
        kind: draft.kind !== init.kind ? draft.kind : null,
        requiredClearance: reqChanged ? req : null,
      });
    }
    return out;
  }, [draft, init, refv]);
  const dirty = ops === null || ops.length > 0;
  const apply = () => {
    if (ops && ops.length) void commitEdit(ops);
  };
  return (
    <form noValidate className="insp" onSubmit={(e) => (e.preventDefault(), apply())} aria-label={`Edit ${refv.name}`}>
      <div className="insp-title">
        <Icon name="ghost" />
        <label className="text-field grow">
          <span className="sr-only">Reference name</span>
          <input value={draft.name} maxLength={40} onChange={(e) => upd("name")(e.target.value)} />
        </label>
        <span className="id-chip mono">{refv.id}</span>
      </div>
      <div className="seg" role="group" aria-label="Kind">
        <button type="button" aria-pressed={draft.kind === "object"} onClick={() => setDraft((d) => ({ ...d, kind: "object" }))}>Reference object</button>
        <button type="button" aria-pressed={draft.kind === "clearance"} onClick={() => setDraft((d) => ({ ...d, kind: "clearance" }))}>Clearance volume</button>
      </div>
      <fieldset>
        <legend>Size</legend>
        <div className="grid3">
          <NumberField label="Width X" value={draft.w} onChange={upd("w")} onEnter={apply} min={0.2} />
          <NumberField label="Depth Y" value={draft.d} onChange={upd("d")} onEnter={apply} min={0.2} />
          <NumberField label="Height Z" value={draft.h} onChange={upd("h")} onEnter={apply} min={0.2} />
        </div>
      </fieldset>
      <fieldset>
        <legend>Centre position</legend>
        <div className="grid3">
          <NumberField label="X" value={draft.x} onChange={upd("x")} onEnter={apply} />
          <NumberField label="Y" value={draft.y} onChange={upd("y")} onEnter={apply} />
          <NumberField label="Z" value={draft.z} onChange={upd("z")} onEnter={apply} />
        </div>
      </fieldset>
      {draft.kind === "clearance" ? (
        <fieldset className="req-field">
          <legend>Required clearance</legend>
          <div className="grid3">
            <NumberField label="Minimum gap" value={draft.req} onChange={upd("req")} onEnter={apply} min={0} max={MAX_REQUIRED_CLEARANCE_MM} testId="ref-required" />
          </div>
          <p className="hint">
            The gap every printed part must keep from this volume, measured on the built solids. 0 means parts may come right up to it but must not
            overlap or touch. This is separate from the {mm(FIT_TOLERANCE_MM)} mm tolerance Fit Lab uses internally to decide whether two solids touch.
            Max {MAX_REQUIRED_CLEARANCE_MM} mm.
          </p>
        </fieldset>
      ) : (
        <p className="hint">Reference objects have no required clearance: parts may rest against them. Use a clearance volume for space that must stay free.</p>
      )}
      <div className="row insp-actions">
        <button type="submit" className="btn btn-primary" disabled={!editable || !dirty || ops === null}>
          <Icon name="check" /> Apply changes
        </button>
        <button type="button" className="btn btn-ghost" disabled={!dirty} onClick={() => setDraft(init)}>Revert</button>
        <button
          type="button"
          className="icon-btn danger"
          aria-label={`Delete ${refv.name}`}
          disabled={!editable}
          onClick={async () => {
            if (await commitEdit([{ type: "remove_reference", target: refv.id }])) select(null);
          }}
        >
          <Icon name="trash" />
        </button>
      </div>
      {ops === null && <p className="field-error" role="alert">{draft.kind === "clearance" && !sameNum(draft.req, init.req) && !inRange(parse(draft.req), 0, MAX_REQUIRED_CLEARANCE_MM) ? `Required clearance must be a number from 0 to ${MAX_REQUIRED_CLEARANCE_MM} mm.` : RANGE_HINT}</p>}
    </form>
  );
}

function grow(b: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }, by: number) {
  return { min: { x: b.min.x - by, y: b.min.y - by, z: b.min.z - by }, max: { x: b.max.x + by, y: b.max.y + by, z: b.max.z + by } };
}
