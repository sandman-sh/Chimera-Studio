import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.tsx";

const EXIT_MS = 180;

/** Native <dialog> as a modal: focus trap, Escape to close, focus returns to the opener, animated in and out. */
export function Dialog({ title, onClose, children, testId, icon }: { title: string; onClose: () => void; children: ReactNode; testId?: string; icon?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    const d = ref.current;
    const opener = document.activeElement as HTMLElement | null;
    d?.showModal();
    return () => {
      d?.close();
      opener?.focus?.();
    };
  }, []);
  const requestClose = useCallback(() => {
    if (closing) return;
    setClosing(true);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    setTimeout(onClose, reduce ? 0 : EXIT_MS);
  }, [closing, onClose]);
  return (
    <dialog
      ref={ref}
      className={`dialog${closing ? " is-closing" : ""}`}
      aria-labelledby="dialog-title"
      data-testid={testId}
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) requestClose();
      }}
    >
      <div className="dialog-head">
        <h2 id="dialog-title">
          {icon && <Icon name={icon} size={18} />}
          {title}
        </h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={requestClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}
