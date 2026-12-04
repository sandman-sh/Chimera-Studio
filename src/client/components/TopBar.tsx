import { useEffect, useState } from "react";
import { renameRoom } from "../actions.ts";
import { set, useStore } from "../store.ts";
import { Icon } from "./Icon.tsx";
import { Logo } from "./Logo.tsx";

export function Wordmark() {
  return (
    <div className="wordmark">
      <Logo size={28} />
      <span className="wordmark-text">
        Chimera <span>Studio</span>
      </span>
    </div>
  );
}
export function TopBar() {
  const room = useStore((s) => s.room);
  const connection = useStore((s) => s.connection);
  const syncing = useStore((s) => s.syncing);
  const presence = useStore((s) => s.presence);
  const me = useStore((s) => s.me);
  const current = useStore((s) => s.current);
  const [name, setName] = useState(room?.name ?? "");
  useEffect(() => setName(room?.name ?? ""), [room?.name]);

  const conn =
    connection === "online" && !syncing
      ? { cls: "ok", text: "Live" }
      : connection === "reconnecting"
        ? { cls: "warn", text: syncing ? "Reconnecting…" : "Syncing…" }
        : connection === "offline"
          ? { cls: "err", text: "Offline" }
          : { cls: "warn", text: "Connecting…" };

  return (
    <header className="topbar">
      <Wordmark />
      <button type="button" className="icon-btn only-narrow" aria-label="Scene tree" onClick={() => set((s) => ({ drawer: s.drawer === "tree" ? null : "tree" }))}>
        <Icon name="menu" />
      </button>
      <label className="room-name">
        <span className="sr-only">Room name</span>
        <input
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            if (!name.trim()) setName(room?.name ?? "");
            void renameRoom(name);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") {
              setName(room?.name ?? "");
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
      </label>
      {current && <span className="rev-pill mono" title="Current committed revision">r{current.number}</span>}
      <div className="spacer" />
      <ul className="people" aria-label="People in the room">
        {presence.map((p) => (
          <li key={p.clientId} title={`${p.name}${p.clientId === me.id ? " (you)" : ""}${p.lastAction ? ` · last: ${p.lastAction}` : ""}`}>
            <span className="avatar" style={{ borderColor: p.color, color: p.color }}>
              {p.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="person-name">{p.clientId === me.id ? `${p.name} (you)` : p.name}</span>
          </li>
        ))}
      </ul>
      <span className={`conn conn-${conn.cls}`} role="status" aria-live="polite" data-testid="connection">
        <span className="dot" aria-hidden="true" />
        <span className="conn-text">{conn.text}</span>
      </span>
      <button type="button" className="btn" onClick={() => set({ shareOpen: true })}>
        <Icon name="share" /> <span className="hide-narrow">Share room</span>
      </button>
      <button type="button" className="btn btn-primary" onClick={() => set({ exportOpen: true, exportRevisionId: current?.id ?? null })}>
        <Icon name="download" /> <span className="hide-narrow">Export</span>
      </button>
      <button type="button" className="icon-btn only-narrow" aria-label="Inspector and Fit Lab" onClick={() => set((s) => ({ drawer: s.drawer === "inspector" ? null : "inspector" }))}>
        <Icon name="sliders" />
      </button>
    </header>
  );
}
