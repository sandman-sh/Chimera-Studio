import { useState } from "react";
import { type FitPair, REPAIR_MARGIN_MM, isFailing } from "../../shared/fit.ts";
import { findPart, findReference, mm, partBBox, referenceBBox, unionBBox } from "../../shared/scene.ts";
import { proposeOperations, select, submitPrompt } from "../actions.ts";
import { canEdit, requestCamera, set, useStore } from "../store.ts";
import { Icon, StatusBadge } from "./Icon.tsx";

export function FitLab() {
  const current = useStore((s) => s.current);
  const preview = useStore((s) => s.preview);
  const ai = useStore((s) => s.ai);
  const editable = useStore(canEdit);
  const [showClear, setShowClear] = useState(false);
  if (!current) return null;
  const fit = preview ? preview.fit : current.fit;
  const scene = preview ? preview.scene : current.scene;
  const label = preview ? "Preview fit" : `r${current.number} fit`;

  if (!fit || scene.references.length === 0 || scene.parts.length === 0) {
    return (
      <section className="fitlab" aria-label="Fit Lab">
        <div className="panel-head">
          <h2><Icon name="flask" /> Fit Lab</h2>
        </div>
        <p className="hint pad">
          {scene.references.length === 0
            ? "Add a reference object and a clearance volume. Fit Lab checks every part against them with Forma."
            : "Add or build a part to check it against the reference volumes."}
        </p>
      </section>
    );
  }

  const flagged = fit.pairs.filter((p) => p.status !== "clear");
  const clear = fit.pairs.filter((p) => p.status === "clear");
  const order = { blocked: 0, touching: 1, too_close: 2, clear: 3 };
  flagged.sort((a, b) => order[a.status] - order[b.status]);

  const focus = (p: FitPair) => {
    const box = p.overlap?.bbox ?? unionBBox([
      ...(findPart(scene, p.partId) ? [partBBox(findPart(scene, p.partId)!)] : []),
      ...(findReference(scene, p.referenceId) ? [referenceBBox(findReference(scene, p.referenceId)!)] : []),
    ]);
    const pad = p.overlap ? 14 : 6;
    requestCamera("focus", { min: { x: box.min.x - pad, y: box.min.y - pad, z: box.min.z - pad }, max: { x: box.max.x + pad, y: box.max.y + pad, z: box.max.z + pad } });
    select(p.partId);
    set({ fitChecked: true });
  };

  return (
    <section className="fitlab" aria-label="Fit Lab" data-testid="fitlab">
      <div className="panel-head">
        <h2><Icon name="flask" /> Fit Lab</h2>
        <span className="muted small">{label}</span>
        <span className="spacer" />
        <span data-testid="fit-status"><StatusBadge status={fit.status} /></span>
      </div>
      <p className="hint pad">
        Forma measures every part against every reference volume on the built solids, cutouts included, even when a volume is hidden.{" "}
        <strong>Blocked</strong> = shared material. <strong>Touching</strong> = contact within the {mm(fit.toleranceMm)} mm modelling tolerance.{" "}
        <strong>Too close</strong> = a gap smaller than the clearance you required for that volume. <strong>Clear</strong> = the gap meets it.
      </p>
      <details className="fit-limits pad">
        <summary>What Fit Lab does not check</summary>
        <p className="hint">
          It measures modelled geometry only: the distance between the built (faceted) solids, rounded to 0.0001 mm. Meeting a required clearance is not a
          guarantee that a printer reproduces it, that a part is strong enough, or that a print succeeds. It does not know your material, shrinkage,
          supports or slicer settings. Test-print critical fits.
        </p>
      </details>
      <ul className="fit-list" key={preview ? preview.id : current.id}>
        {flagged.map((p) => (
          <li key={`${p.partId}|${p.referenceId}`} className={`fit-item fit-${p.status}`} data-testid={`fit-${p.status}`}>
            <div className="fit-line">
              <StatusBadge status={p.status} compact />
              <span className="fit-pair">
                <strong>{p.partName}</strong> <span className="muted">vs</span> {p.referenceName}
                <span className={`kind-chip ${p.referenceKind}`}>{p.referenceKind === "object" ? "Reference" : "Clearance"}</span>
              </span>
            </div>
            <p className="fit-msg">{explain(p)}</p>
            <Measurement p={p} />
            {p.overlap && (
              <p className="mono small muted">
                Overlap X {mm(p.overlap.bbox.min.x)}…{mm(p.overlap.bbox.max.x)} · Y {mm(p.overlap.bbox.min.y)}…{mm(p.overlap.bbox.max.y)} · Z {mm(p.overlap.bbox.min.z)}…{mm(p.overlap.bbox.max.z)} mm
                {p.overlap.approximate ? " (approximate: bounding boxes, because the exact intersection could not be computed)" : ""}
              </p>
            )}
            <div className="row">
              <button type="button" className="btn btn-small" onClick={() => focus(p)}>
                <Icon name="target" /> Focus
              </button>
              {isFailing(p) && !preview && (
                <>
                  <button
                    type="button"
                    className="btn btn-small btn-primary"
                    disabled={!editable}
                    title={`Cuts the part back to ${mm(marginFor(p))} mm from ${p.referenceName} and re-checks the fit`}
                    onClick={() =>
                      void proposeOperations(
                        [{ type: "cut_from_reference", target: p.partId, reference: p.referenceId, margin: marginFor(p) }],
                        `Cut an opening in ${p.partName} to clear ${p.referenceName}`,
                      )
                    }
                  >
                    <Icon name="wand" /> Propose cutout
                  </button>
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={!editable || !ai?.configured}
                    title={ai?.configured ? "Ask the AI for a correction" : ai?.reason ?? "AI unavailable"}
                    onClick={() => {
                      select(p.partId);
                      void submitPrompt(`${p.partName} fails ${p.referenceName}: ${describeFailure(p)}. Propose a correction so it meets the clearance.`);
                    }}
                  >
                    Ask AI to fix
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
        {flagged.length === 0 && (
          <li className="fit-item fit-clear">
            <div className="fit-line">
              <StatusBadge status="clear" compact />
              <span>Every part meets every clearance volume.</span>
            </div>
          </li>
        )}
      </ul>
      {clear.length > 0 && (
        <div className="pad">
          <button type="button" className="link-btn" aria-expanded={showClear} onClick={() => setShowClear(!showClear)}>
            {showClear ? "Hide" : "Show"} {clear.length} clear pair{clear.length === 1 ? "" : "s"}
          </button>
          {showClear && (
            <ul className="fit-list compact">
              {clear.map((p) => (
                <li key={`${p.partId}|${p.referenceId}`} className="fit-item fit-clear">
                  <StatusBadge status="clear" compact /> <span className="small">{p.message}</span>
                  <Measurement p={p} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

/** Measured vs required distance, for clearance volumes. Old reports without a requirement field show distance only. */
function Measurement({ p }: { p: FitPair }) {
  if (p.referenceKind !== "clearance") return null;
  const req = p.requiredClearance ?? 0;
  const met = p.status === "clear";
  return (
    <p className={`fit-measure${met ? " is-met" : " is-unmet"}`} data-testid="fit-measure">
      <span className="mono">Measured {p.status === "blocked" ? "overlap" : `${mm(p.minDistance)} mm`}</span>
      <span className="mono">Required {req > 0 ? `≥ ${mm(req)} mm` : "no overlap or contact"}</span>
      <span className="fit-verdict">
        <Icon name={met ? "check" : p.status === "blocked" ? "blocked" : "gap"} size={13} />
        {met ? "Meets requirement" : p.status === "blocked" ? "Blocked" : p.status === "touching" ? "Too close (touching)" : "Too close"}
      </span>
    </p>
  );
}

function marginFor(p: FitPair) {
  return Math.round(((p.requiredClearance ?? 0) + REPAIR_MARGIN_MM) * 1000) / 1000;
}

function describeFailure(p: FitPair) {
  if (p.overlap) {
    const s = p.overlap.size;
    return `${mm(s.x)} × ${mm(s.y)} × ${mm(s.z)} mm overlap`;
  }
  const req = p.requiredClearance ?? 0;
  return `measured ${mm(p.minDistance)} mm${req > 0 ? `, ${mm(req)} mm required` : ""}`;
}

/** Plain explanation in terms of the submitted dimensions and volumes. */
function explain(p: FitPair) {
  if (p.status === "blocked" && p.overlap) {
    const s = p.overlap.size;
    return `${p.partName} fills a ${mm(s.x)} × ${mm(s.y)} × ${mm(s.z)} mm region${p.overlap.approximate ? "" : ` (${mm(p.overlap.volume)} mm³)`} of ${p.referenceName}, which must stay empty.`;
  }
  if (p.status === "touching") {
    return p.referenceKind === "object"
      ? `${p.partName} is in contact with ${p.referenceName} (within ${mm(0.05)} mm, no overlap). Expected for a part that holds it.`
      : `${p.partName} touches the edge of ${p.referenceName} with no overlap. Set a required clearance to keep a printing gap.`;
  }
  if (p.status === "too_close") {
    return `${p.partName} does not overlap ${p.referenceName}, but the gap is ${mm(p.minDistance)} mm where ${mm(p.requiredClearance ?? 0)} mm is required.`;
  }
  return p.message;
}