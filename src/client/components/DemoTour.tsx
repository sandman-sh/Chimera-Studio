import { EXAMPLES } from "../../shared/example.ts";
import { collisionCandidate, collisionOperation, collisionPrompt, tourProgress, type TourStepId } from "../../shared/tour.ts";
import { isFailing, repairMargin } from "../../shared/fit.ts";
import { mm } from "../../shared/scene.ts";
import { proposeOperations, select } from "../actions.ts";
import { canEdit, set, useStore } from "../store.ts";
import { Icon } from "./Icon.tsx";

const COPY: Record<TourStepId, { title: string; why: string }> = {
  example: { title: "Load the real object", why: "Exact reference volumes: the thing you hold and the space that must stay empty." },
  build: { title: "Ask Siro for a part", why: "Siro proposes; Forma builds the solid. Nothing is shared until Apply." },
  fit: { title: "Read Fit Lab", why: "Every part is checked against every volume on the built solids." },
  collide: { title: "Introduce a collision", why: "Move the closest part into a clearance volume and watch Fit Lab measure it." },
  repair: { title: "Repair with a cutout", why: "One click cuts the part back to the required clearance (+0.5 mm) and re-checks the fit." },
  export: { title: "Export for printing", why: "STL or 3MF in millimetres, parts only. Your slicer does the rest." },
};

/** Six-step guided path through the core workflow. Progress is derived from shared history, so a teammate's edits count. */
export function DemoTour() {
  const current = useStore((s) => s.current);
  const history = useStore((s) => s.history);
  const open = useStore((s) => s.tourOpen);
  const fitChecked = useStore((s) => s.fitChecked);
  const exported = useStore((s) => s.exported);
  const preview = useStore((s) => s.preview);
  const editable = useStore(canEdit);
  const room = useStore((s) => s.room);
  if (!current) return null;
  const scene = current.scene;
  const steps = tourProgress(scene, history, current, { fitChecked, exported });
  const doneCount = steps.filter((s) => s.done).length;
  const active = steps.find((s) => !s.done)?.id ?? null;
  const candidate = collisionCandidate(scene, current.fit);
  const failing = current.fit?.pairs.find(isFailing) ?? null;
  const failingRef = failing ? scene.references.find((r) => r.id === failing.referenceId) ?? null : null;
  const example = Object.values(EXAMPLES).find((e) => e.roomName === room?.name) ?? EXAMPLES["usb-hub"];

  if (!open) {
    return (
      <button type="button" className="tour-pill" onClick={() => set({ tourOpen: true })} data-testid="tour-open">
        <Icon name="crystal" /> Guided demo {doneCount}/{steps.length}
      </button>
    );
  }

  const openSiro = (text: string) => {
    set({ promptDraft: text, siroOpen: true });
    const from = document.activeElement;
    setTimeout(() => {
      if (document.activeElement === from || document.activeElement === document.body) document.getElementById("prompt-input")?.focus();
    }, 240);
  };
  const checkFit = () => {
    set({ fitChecked: true, drawer: innerWidth <= 900 ? "inspector" : null });
    setTimeout(() => document.querySelector('[data-testid="fitlab"], .fitlab')?.scrollIntoView({ block: "start", behavior: "smooth" }), 60);
  };

  const action = (id: TourStepId) => {
    switch (id) {
      case "example":
        return <span className="tour-hint">Use the buttons in the empty room.</span>;
      case "build":
        return (
          <button type="button" className="btn btn-small btn-primary" disabled={!editable} onClick={() => openSiro(example.buildPrompt)} data-testid="tour-build">
            <Icon name="send" /> Write it in Siro
          </button>
        );
      case "fit":
        return (
          <button type="button" className="btn btn-small btn-primary" onClick={checkFit} data-testid="tour-fit">
            <Icon name="flask" /> Show Fit Lab
          </button>
        );
      case "collide":
        if (!candidate) return <span className="tour-hint">No part sits next to a clearance volume. Move one in with the inspector.</span>;
        return (
          <>
            <span className="tour-hint">
              {candidate.partName} is {mm(candidate.gap)} mm from {candidate.referenceName}.
            </span>
            <span className="row">
              <button
                type="button"
                className="btn btn-small btn-primary"
                disabled={!editable || !!preview}
                onClick={() => {
                  select(candidate.partId);
                  openSiro(collisionPrompt(candidate));
                }}
                data-testid="tour-collide-ai"
              >
                <Icon name="send" /> Ask Siro
              </button>
              <button
                type="button"
                className="btn btn-small"
                disabled={!editable || !!preview}
                onClick={() => {
                  const edit = collisionOperation(scene, candidate);
                  if (!edit) return;
                  select(candidate.partId);
                  void proposeOperations([edit.op], edit.summary, "manual");
                }}
                data-testid="tour-collide-direct"
                title="Creates the same preview without calling the AI"
              >
                Preview without AI
              </button>
            </span>
          </>
        );
      case "repair":
        if (!failing || !failingRef) return <span className="tour-hint">Apply the failing preview first, then come back here.</span>;
        return (
          <>
            <span className="tour-hint">
              The cut leaves {mm(repairMargin(failingRef))} mm around {failing.referenceName}
              {(failingRef.requiredClearance ?? 0) > 0 ? ` (${mm(failingRef.requiredClearance ?? 0)} mm required + 0.5 mm margin)` : " (0.5 mm margin)"}.
            </span>
            <button
              type="button"
              className="btn btn-small btn-primary"
              disabled={!editable || !!preview}
              onClick={() =>
                void proposeOperations(
                  [{ type: "cut_from_reference", target: failing.partId, reference: failing.referenceId, margin: repairMargin(failingRef) }],
                  `Cut an opening in ${failing.partName} to clear ${failing.referenceName}`,
                )
              }
              data-testid="tour-repair"
            >
              <Icon name="wand" /> Propose cutout
            </button>
          </>
        );
      case "export":
        return (
          <button
            type="button"
            className="btn btn-small btn-primary"
            onClick={() => set({ exportOpen: true, exportRevisionId: current.id })}
            data-testid="tour-export"
          >
            <Icon name="download" /> Open export
          </button>
        );
    }
  };

  return (
    <section className="tour" aria-label="Guided demo" data-testid="tour">
      <header className="tour-head">
        <Icon name="crystal" />
        <strong>Guided demo</strong>
        <span className="tour-count" aria-label={`${doneCount} of ${steps.length} steps done`}>{doneCount}/{steps.length}</span>
        <span className="spacer" />
        <button type="button" className="icon-btn tiny" aria-label="Collapse guided demo" onClick={() => set({ tourOpen: false })}>
          <Icon name="x" size={12} />
        </button>
      </header>
      <ol className="tour-steps">
        {steps.map((s, i) => {
          const isActive = s.id === active;
          return (
            <li key={s.id} className={`tour-step${s.done ? " is-done" : ""}${isActive ? " is-active" : ""}`} aria-current={isActive ? "step" : undefined}>
              <span className="tour-mark" aria-hidden="true">{s.done ? <Icon name="check" size={12} /> : i + 1}</span>
              <div className="tour-body">
                <span className="tour-title">
                  {COPY[s.id].title}
                  <span className="sr-only">{s.done ? " (done)" : isActive ? " (current step)" : ""}</span>
                </span>
                {isActive && (
                  <>
                    <span className="tour-why">{COPY[s.id].why}</span>
                    <span className="tour-actions">{action(s.id)}</span>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {active === null && (
        <p className="tour-done" role="status">
          <Icon name="bolt" /> That is the whole loop. Invite a teammate with Share room and try it together.
        </p>
      )}
    </section>
  );
}