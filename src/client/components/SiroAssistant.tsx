import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { set, useStore } from "../store.ts";
import { Composer } from "./Composer.tsx";
import { Icon } from "./Icon.tsx";
import { Logo } from "./Logo.tsx";

type Point = { x: number; y: number };
const MARGIN = 12;

/**
 * Floating, movable Siro workshop. The header uses direct transform updates while dragging so the rest of the React
 * tree does not render every pointer frame. Pointer capture keeps dragging reliable outside the header.
 */
export function SiroAssistant() {
  const open = useStore((s) => s.siroOpen);
  const maximized = useStore((s) => s.siroMaximized);
  const busy = useStore((s) => s.busy === "prompt");
  const ai = useStore((s) => s.ai);
  const mode = aiMode(ai);
  const unread = useStore((s) => s.chat.length);
  const panel = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const position = useRef<Point>({ x: 0, y: 0 });
  const initialized = useRef(false);
  const drag = useRef<{ pointerId: number; origin: Point; start: Point } | null>(null);
  const [dragging, setDragging] = useState(false);

  const apply = useCallback((p: Point) => {
    position.current = p;
    if (panel.current) panel.current.style.transform = `translate3d(${p.x}px, ${p.y}px, 0)`;
  }, []);

  const clamp = useCallback((p: Point): Point => {
    const el = panel.current;
    if (!el) return p;
    return {
      x: Math.min(Math.max(MARGIN, p.x), Math.max(MARGIN, innerWidth - el.offsetWidth - MARGIN)),
      y: Math.min(Math.max(MARGIN, p.y), Math.max(MARGIN, innerHeight - el.offsetHeight - MARGIN)),
    };
  }, []);

  useLayoutEffect(() => {
    if (!open || maximized || innerWidth <= 700) return;
    requestAnimationFrame(() => {
      const el = panel.current;
      if (!el) return;
      if (!initialized.current) {
        initialized.current = true;
        apply(clamp({ x: innerWidth - el.offsetWidth - 24, y: Math.max(64, (innerHeight - el.offsetHeight) / 2) }));
      } else apply(clamp(position.current));
    });
  }, [open, maximized, apply, clamp]);

  useEffect(() => {
    // Return focus to the launcher only if it was lost with the closing chat; never take it from where the user has since moved it.
    if (wasOpen.current && !open)
      requestAnimationFrame(() => {
        const a = document.activeElement;
        if (!a || a === document.body || panel.current?.contains(a)) launcher.current?.focus();
      });
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    const onResize = () => {
      if (open && !maximized && innerWidth > 700) apply(clamp(position.current));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open && !useStore.getState().exportOpen && !useStore.getState().shareOpen) set({ siroOpen: false });
    };
    addEventListener("resize", onResize);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("resize", onResize);
      removeEventListener("keydown", onKey);
    };
  }, [open, maximized, apply, clamp]);

  const pointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (maximized || innerWidth <= 700 || e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointerId: e.pointerId, origin: { x: e.clientX, y: e.clientY }, start: { ...position.current } };
    setDragging(true);
  };
  const pointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    apply(clamp({ x: d.start.x + e.clientX - d.origin.x, y: d.start.y + e.clientY - d.origin.y }));
  };
  const pointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const openChat = () => {
    set({ siroOpen: true });
    const from = document.activeElement;
    setTimeout(() => {
      if (document.activeElement === from || document.activeElement === document.body) document.getElementById("prompt-input")?.focus();
    }, 240);
  };

  return (
    <>
      <button
        ref={launcher}
        type="button"
        className={`siro-launcher${open ? " is-open" : ""}${busy ? " is-thinking" : ""}`}
        aria-label={open ? "Siro chat is open" : "Open Siro AI chat"}
        aria-expanded={open}
        onClick={openChat}
        data-testid="siro-launcher"
      >
        <span className="siro-launcher-ring" aria-hidden="true" />
        <Logo size={46} />
        <span className="siro-launcher-label">Ask Siro</span>
        {!open && unread > 1 && <span className="siro-unread" aria-label={`${unread - 1} Siro messages`}>{Math.min(9, unread - 1)}</span>}
      </button>

      <div
        ref={panel}
        className={`siro-overlay${open ? " is-open" : ""}${maximized ? " is-maximized" : ""}${dragging ? " is-dragging" : ""}`}
        role="dialog"
        aria-modal="false"
        aria-label="Chat with Siro"
        aria-hidden={!open}
        data-testid="siro-overlay"
      >
        <div className="siro-window-shell">
          <div
            className="siro-window-head"
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onPointerCancel={pointerUp}
        >
          <span className="siro-window-grip" aria-hidden="true"><Icon name="grip" /></span>
          <span className="siro-window-avatar"><Logo size={32} /></span>
          <span className="siro-window-title">
            <strong>Siro</strong>
            <small>{busy ? "shaping your idea…" : mode.label}</small>
          </span>
          <span className={`ai-mode ai-mode-${mode.kind}`} data-testid="ai-mode" title={mode.detail}>{mode.chip}</span>
          <span className={`siro-window-status${busy ? " is-thinking" : ""}`} aria-hidden="true" />
          <button
            type="button"
            className="icon-btn siro-maximize"
            aria-label={maximized ? "Restore Siro chat window" : "Maximize Siro chat window"}
            onClick={() => set({ siroMaximized: !maximized })}
          >
            <Icon name={maximized ? "restore" : "maximize"} />
          </button>
          <button type="button" className="icon-btn" aria-label="Close Siro chat" onClick={() => set({ siroOpen: false })}>
            <Icon name="x" />
          </button>
          </div>
          <div className="siro-window-body">
            <Composer />
          </div>
        </div>
      </div>
    </>
  );
}

/** How Siro is answering right now. Shown in the chat header so fixture mode is never mistaken for live AI. */
export function aiMode(ai: { configured: boolean; provider: string; model: string | null; reason: string | null } | null) {
  if (!ai) return { kind: "off", chip: "AI …", label: "Checking AI status…", detail: "Checking AI status" } as const;
  if (ai.provider === "fixture") {
    return {
      kind: "fixture",
      chip: "Offline demo",
      label: "Offline demo planner · no AI model",
      detail: "AI_PROVIDER=fixture: a deterministic planner that understands the USB hub demo prompts only. Geometry, Fit Lab and export are real.",
    } as const;
  }
  if (!ai.configured) return { kind: "off", chip: "AI off", label: "AI is off on this server", detail: ai.reason ?? "AI is not configured" } as const;
  return { kind: "live", chip: "Live AI", label: `Live AI · ${ai.model ?? ai.provider}`, detail: `Prompts go to ${ai.model ?? ai.provider} through the server. Output is validated before Forma builds it.` } as const;
}
