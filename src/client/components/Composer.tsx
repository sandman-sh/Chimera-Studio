import { useEffect, useRef } from "react";
import { DEMO_PROMPTS } from "../../shared/example.ts";
import { LIMITS } from "../../shared/operations.ts";
import { findPart, mm } from "../../shared/scene.ts";
import { applyPreview, discardPreview, regeneratePreview, select, submitPrompt } from "../actions.ts";
import { canEdit, set, useStore } from "../store.ts";
import { Icon, StatusBadge } from "./Icon.tsx";
import { Logo } from "./Logo.tsx";

export function Composer() {
  const draft = useStore((s) => s.promptDraft);
  const current = useStore((s) => s.current);
  const selected = useStore((s) => s.selectedPartId);
  const ai = useStore((s) => s.ai);
  const busy = useStore((s) => s.busy);
  const editable = useStore(canEdit);
  const syncing = useStore((s) => s.syncing);
  const connection = useStore((s) => s.connection);
  const input = useRef<HTMLTextAreaElement>(null);
  const part = selected && current ? findPart(current.scene, selected) : undefined;
  const aiOff = ai && !ai.configured;
  const send = () => {
    const text = draft.trim();
    if (!text || !editable || aiOff) return;
    void submitPrompt(text);
  };
  const hasParts = (current?.scene.parts.length ?? 0) > 0;
  const examples = ai?.provider === "fixture"
    ? hasParts
      ? [DEMO_PROMPTS.moveWall, DEMO_PROMPTS.fix]
      : [DEMO_PROMPTS.build]
    : hasParts
    ? [DEMO_PROMPTS.moveWall, DEMO_PROMPTS.fix, "Add a torus handle to the selected part."]
    : [
        DEMO_PROMPTS.build,
        "Build a small pumpkin-shaped tealight holder, 70 mm wide.",
        "Create a 120 mm desk organizer with three pen cups and a phone stand.",
      ];

  return (
    <section className="composer" aria-label="Chat with Siro">
      <SiroChat busy={busy === "prompt"} />
      <PreviewCard />
      {aiOff && (
        <div className="callout warn" role="status">
          <Icon name="warn" />
          <div>
            <strong>Siro is sleeping.</strong> {ai?.reason} The example room, inspector edits, Fit Lab cutouts and export still work.
          </div>
        </div>
      )}
      <form
        className="prompt-row"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <div className="selection-chip" aria-live="polite">
          {part ? (
            <>
              <span className="muted">Selected</span> <strong>{part.name}</strong>
              <button type="button" className="icon-btn tiny" aria-label="Clear selection" onClick={() => select(null)}>
                <Icon name="x" size={12} />
              </button>
            </>
          ) : (
            <span className="muted">Whole scene</span>
          )}
        </div>
        <label className="sr-only" htmlFor="prompt-input">Message Siro</label>
        <textarea
          id="prompt-input"
          ref={input}
          rows={1}
          maxLength={LIMITS.maxPromptLength}
          placeholder={aiOff ? "Siro is off on this server. Use the inspector to edit." : "Message Siro… describe an object, dimensions, or the next change."}
          value={draft}
          disabled={!!aiOff}
          onChange={(e) => set({ promptDraft: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          data-testid="prompt-input"
        />
        <button type="submit" className="btn btn-primary siro-send" disabled={!editable || !draft.trim() || !!aiOff} data-testid="prompt-send">
          {busy === "prompt" ? <span className="spinner" aria-hidden="true" /> : <Icon name="send" />}
          <span>{busy === "prompt" ? "Shaping" : "Ask Siro"}</span>
        </button>
      </form>
      <div className="examples" aria-label="Example prompts">
        {syncing || connection !== "online" ? (
          <span className="muted small">Siro waits until the room reconnects and loads the newest revision.</span>
        ) : (
          examples.map((ex) => (
            <button
              key={ex}
              type="button"
              className="chip"
              onClick={() => {
                set({ promptDraft: ex });
                input.current?.focus();
              }}
            >
              {ex}
            </button>
          ))
        )}
      </div>
    </section>
  );
}

function SiroChat({ busy }: { busy: boolean }) {
  const chat = useStore((s) => s.chat);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [chat.length, busy]);
  return (
    <div className="siro-chat" aria-label="Conversation with Siro" aria-live="polite">
      <div className="siro-head">
        <span className="siro-avatar"><Logo size={25} /></span>
        <span><strong>Siro</strong><small>AI workshop spirit</small></span>
        <span className={`siro-orb${busy ? " is-thinking" : ""}`} aria-hidden="true" />
      </div>
      <div className="chat-stream">
        {chat.map((m) => (
          <div
            key={m.id}
            className={`chat-message chat-${m.role} chat-${m.kind}`}
            data-testid={m.kind === "question" ? "clarify" : m.kind === "error" ? "prompt-error" : undefined}
          >
            {m.role === "siro" && <span className="chat-speaker"><Logo size={18} /></span>}
            <div className="chat-bubble">{m.text}</div>
          </div>
        ))}
        {busy && (
          <div className="chat-message chat-siro chat-thinking" role="status">
            <span className="chat-speaker"><Logo size={18} /></span>
            <div className="chat-bubble"><i /><i /><i /><span className="sr-only">Siro is shaping a response</span></div>
          </div>
        )}
        <div ref={end} />
      </div>
    </div>
  );
}

function PreviewCard() {
  const preview = useStore((s) => s.preview);
  const stale = useStore((s) => s.previewStaleBy);
  const current = useStore((s) => s.current);
  const busy = useStore((s) => s.busy);
  const editable = useStore(canEdit);
  if (!preview) return null;
  const before = current?.fitStatus;
  return (
    <div className={`preview-card${stale ? " is-stale" : ""}`} role="region" aria-label="Preview" data-testid="preview-card">
      <div className="preview-head">
        <span className="tag tag-preview">Siro’s preview</span>
        <strong className="preview-summary" data-testid="preview-summary">{preview.summary}</strong>
        <span className="spacer" />
        <span className="small muted">Fit</span>
        <StatusBadge status={preview.fitStatus} compact />
        {before && before !== preview.fitStatus && <span className="small muted">(was {before})</span>}
      </div>
      <RequirementSummary />
      <ul className="changes">
        {preview.changes.slice(0, 8).map((c, i) => (
          <li key={i}>{c}</li>
        ))}
        {preview.changes.length > 8 && <li className="muted">…and {preview.changes.length - 8} more</li>}
      </ul>
      {stale ? (
        <div className="callout warn" role="alert" data-testid="stale-notice">
          <Icon name="warn" />
          <div>
            This preview is stale: {stale.author.name} committed r{stale.number} ({stale.summary}) after it was made. Applying it could overwrite their work, so it is blocked.
          </div>
        </div>
      ) : null}
      <div className="row">
        {stale ? (
          <button type="button" className="btn btn-primary" disabled={busy !== null || !editable} onClick={() => void regeneratePreview()} data-testid="regenerate">
            <Icon name="reset" /> Ask Siro to regenerate against r{current?.number}
          </button>
        ) : (
          <button type="button" className="btn btn-primary" disabled={busy !== null || !editable} onClick={() => void applyPreview()} data-testid="apply-preview">
            <Icon name="bolt" /> Apply
          </button>
        )}
        <button type="button" className="btn" disabled={busy === "apply"} onClick={() => void discardPreview()} data-testid="discard-preview">
          <Icon name="x" /> Discard
        </button>
        {preview.author.id !== useStore.getState().me.id && <span className="small muted">by {preview.author.name}</span>}
      </div>
    </div>
  );
}

/** Before Apply: the measured clearance of every pair whose volume has a requirement, from the preview's own build. */
function RequirementSummary() {
  const preview = useStore((s) => s.preview);
  const pairs = preview?.fit?.pairs.filter((p) => (p.requiredClearance ?? 0) > 0) ?? [];
  if (!preview || pairs.length === 0) return null;
  const unmet = pairs.filter((p) => p.status !== "clear");
  const closest = [...pairs].sort((a, b) => a.minDistance - b.minDistance)[0];
  return (
    <p className={`preview-req${unmet.length ? " is-unmet" : " is-met"}`} data-testid="preview-requirement">
      <Icon name={unmet.length ? "gap" : "check"} size={13} />
      {unmet.length
        ? `${unmet.length} part${unmet.length === 1 ? "" : "s"} below required clearance. Closest: ${closest.partName} ${closest.status === "blocked" ? "overlaps" : `at ${mm(closest.minDistance)} mm from`} ${closest.referenceName} (≥ ${mm(closest.requiredClearance ?? 0)} mm required).`
        : `Meets every required clearance. Closest: ${closest.partName} at ${mm(closest.minDistance)} mm from ${closest.referenceName} (≥ ${mm(closest.requiredClearance ?? 0)} mm required).`}
    </p>
  );
}
