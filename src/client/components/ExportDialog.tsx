import { useEffect, useState } from "react";
import type { RevisionDTO } from "../../shared/api.ts";
import { mm, sceneBBox } from "../../shared/scene.ts";
import { api } from "../api.ts";
import { markExported, set, useStore } from "../store.ts";
import { isFailing } from "../../shared/fit.ts";
import { Dialog } from "./Dialog.tsx";
import { Icon, StatusBadge } from "./Icon.tsx";

export function ExportDialog() {
  const open = useStore((s) => s.exportOpen);
  const room = useStore((s) => s.room);
  const history = useStore((s) => s.history);
  const current = useStore((s) => s.current);
  const revId = useStore((s) => s.exportRevisionId) ?? current?.id ?? null;
  const [rev, setRev] = useState<RevisionDTO | null>(null);
  const [downloading, setDownloading] = useState<null | "stl" | "3mf" | "glb">(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  useEffect(() => {
    if (!open || !room || !revId) return;
    if (current && current.id === revId) {
      setRev(current);
      return;
    }
    let alive = true;
    setDownloadError(null);
    void api
      .revision(room.id, revId)
      .then((r) => alive && setRev(r))
      .catch(() => alive && setDownloadError("That revision could not be loaded."));
    return () => {
      alive = false;
    };
  }, [open, room, revId, current]);
  if (!open || !room) return null;
  const close = () => set({ exportOpen: false });
  // Every revision is listed so the selected one is always an option; revisions without parts say so below.
  const exportable = history;
  // While another revision is loading, show nothing for the old one: its files must never be offered under the new selection.
  const shown = rev && rev.id === revId ? rev : null;
  const parts = shown?.scene.parts ?? [];
  const bb = shown ? sceneBBox(shown.scene, false) : null;
  const blocked = shown?.fit?.pairs.filter(isFailing) ?? [];
  const base = shown ? `${slug(room.name)}-r${shown.number}` : "";
  /** Fetch first so a server error becomes a visible message instead of a broken file on disk. */
  const download = async (fmt: "stl" | "3mf" | "glb") => {
    if (!shown) return;
    setDownloading(fmt);
    setDownloadError(null);
    try {
      const res = await fetch(api.exportUrl(room.id, shown.id, fmt));
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? `The server answered ${res.status}.`);
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `${base}.${fmt}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      markExported();
    } catch (e) {
      setDownloadError(e instanceof Error && e.message !== "Failed to fetch" ? e.message : "The server could not be reached.");
    } finally {
      setDownloading(null);
    }
  };

  return (
    <Dialog title="Export for printing" icon="download" onClose={close} testId="export-dialog">
      <label className="text-field">
        <span>Revision</span>
        <select value={revId ?? ""} onChange={(e) => set({ exportRevisionId: e.target.value })} data-testid="export-revision">
          {exportable.map((h) => (
            <option key={h.id} value={h.id}>
              r{h.number} · {h.summary.slice(0, 60)}
              {h.id === current?.id ? " (current)" : ""}
            </option>
          ))}
        </select>
      </label>
      {shown && (
        <>
          <dl className="facts">
            <div>
              <dt>Units</dt>
              <dd className="mono">millimetres</dd>
            </div>
            <div>
              <dt>Overall size</dt>
              <dd className="mono">{bb ? `${mm(bb.max.x - bb.min.x)} × ${mm(bb.max.y - bb.min.y)} × ${mm(bb.max.z - bb.min.z)} mm` : "—"}</dd>
            </div>
            <div>
              <dt>Fit result</dt>
              <dd><StatusBadge status={shown.fitStatus} compact /></dd>
            </div>
          </dl>
          <div>
            <h3 className="small-head">Included parts ({parts.length})</h3>
            <ul className="included">
              {parts.map((p) => (
                <li key={p.id}>{p.name}</li>
              ))}
            </ul>
            <p className="hint">
              Parts are merged into one solid for STL and 3MF. Not included: reference objects, clearance volumes ({shown.scene.references.map((r) => r.name).join(", ") || "none"}), previews, comparison outlines and editor helpers.
            </p>
          </div>
          {blocked.length > 0 && (
            <div className="callout err" role="alert" data-testid="export-blocked">
              <Icon name="warn" />
              <div>
                <strong>{shown.fitStatus === "blocked" ? `Fit check is blocked in r${shown.number}.` : `r${shown.number} does not meet its clearance requirements.`}</strong>{" "}
                {blocked.map((b) => b.message).join("; ")}. You can still download it, or fix it first in Fit Lab.
              </div>
            </div>
          )}
          {parts.length === 0 ? (
            <p className="hint">This revision has no parts to export.</p>
          ) : (
            <div className="downloads">
              {(["stl", "3mf", "glb"] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  className={`btn${fmt === "glb" ? "" : " btn-primary"}`}
                  disabled={downloading !== null}
                  onClick={() => void download(fmt)}
                  data-testid={`dl-${fmt}`}
                >
                  {downloading === fmt ? <span className="spinner" aria-hidden="true" /> : <Icon name="download" />} {fmt.toUpperCase()}{" "}
                  <span className="small">{fmt === "stl" ? "for slicers · mm" : fmt === "3mf" ? "explicit mm unit" : "3D preview"}</span>
                </button>
              ))}
            </div>
          )}
          {downloadError && (
            <div className="callout err" role="alert" data-testid="export-error">
              <Icon name="warn" />
              <div>
                <strong>Export failed.</strong> {downloadError} The revision itself is safe; try again, or pick another format.
              </div>
            </div>
          )}
          <p className="hint">
            STL has no unit field; its numbers are millimetres, which slicers assume. 3MF declares millimetres. Fit Lab checks the modelled clearances only. Your slicer still handles material, supports, orientation and printer settings.
          </p>
          <p className="hint mono">Files: {base}.stl · {base}.3mf · {base}.glb</p>
        </>
      )}
      {!shown && downloadError && <p className="field-error" role="alert">{downloadError}</p>}
    </Dialog>
  );
}

function slug(name: string) {
  const s = name.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 40);
  return s || "chimera-room";
}
