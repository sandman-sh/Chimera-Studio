import { compareWith, undo } from "../actions.ts";
import { canEdit, set, useStore } from "../store.ts";
import { Icon, StatusBadge } from "./Icon.tsx";

const KIND_LABEL: Record<string, string> = {
  initial: "created",
  edit: "AI edit",
  direct: "inspector",
  example: "example",
  undo: "undo",
  fit: "Fit Lab fix",
};

export function History() {
  const history = useStore((s) => s.history);
  const current = useStore((s) => s.current);
  const compare = useStore((s) => s.compare);
  const editable = useStore(canEdit);
  const me = useStore((s) => s.me.id);
  const canUndo = !!current && current.number > 1;
  return (
    <section className="history" aria-label="Revision history">
      <div className="panel-head">
        <h2><Icon name="history" /> History</h2>
        <span className="spacer" />
        <button type="button" className="btn btn-small" onClick={() => void undo()} disabled={!editable || !canUndo} data-testid="undo">
          <Icon name="undo" /> Undo
        </button>
      </div>
      <ol className="history-list" data-testid="history">
        {history.map((h) => (
          <li key={h.id} className={`hist-row${h.id === current?.id ? " is-current" : ""}${compare?.id === h.id ? " is-compare" : ""}`}>
            <span className="mono rev">r{h.number}</span>
            <div className="hist-main">
              <span className="hist-summary" title={h.changes.join("\n")}>{h.summary}</span>
              <span className="small muted">
                {h.author.id === me ? "You" : h.author.name} · {KIND_LABEL[h.kind] ?? h.kind} · {new Date(h.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </span>
            </div>
            {h.number > 1 && <StatusBadge status={h.fitStatus} compact />}
            <div className="hist-actions">
              {h.id !== current?.id && h.number > 1 && (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={compare?.id === h.id ? `Exit comparison with r${h.number}` : `Compare current with r${h.number}`}
                  title={compare?.id === h.id ? "Exit comparison" : "Compare with current"}
                  aria-pressed={compare?.id === h.id}
                  onClick={() => void compareWith(compare?.id === h.id ? null : h.id)}
                >
                  <Icon name="compare" />
                </button>
              )}
              {h.number > 1 && (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Export r${h.number}`}
                  title="Export this revision"
                  onClick={() => set({ exportOpen: true, exportRevisionId: h.id })}
                >
                  <Icon name="download" />
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
