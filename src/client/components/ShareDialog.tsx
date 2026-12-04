import { useState } from "react";
import { set, useStore } from "../store.ts";
import { Dialog } from "./Dialog.tsx";
import { Icon } from "./Icon.tsx";

export function ShareDialog() {
  const open = useStore((s) => s.shareOpen);
  const room = useStore((s) => s.room);
  const [copied, setCopied] = useState(false);
  if (!open || !room) return null;
  const link = `${location.origin}/r/${room.id}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      (document.getElementById("share-link") as HTMLInputElement | null)?.select();
    }
  };
  return (
    <Dialog title="Share room" icon="bat" onClose={() => set({ shareOpen: false })} testId="share-dialog">
      <p>Anyone with this link can join, see the current revision and history, and make edits.</p>
      <div className="share-row">
        <label className="sr-only" htmlFor="share-link">Room link</label>
        <input id="share-link" className="mono" readOnly value={link} onFocus={(e) => e.target.select()} data-testid="share-link" />
        <button type="button" className="btn btn-primary" onClick={() => void copy()}>
          <Icon name={copied ? "check" : "share"} /> {copied ? "Copied" : "Copy link"}
        </button>
      </div>
      <p className="hint" aria-live="polite">{copied ? "Link copied to the clipboard." : "Each person keeps their own camera; edits and revisions are shared."}</p>
    </Dialog>
  );
}
