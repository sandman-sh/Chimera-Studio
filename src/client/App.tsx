import { useEffect, useState } from "react";
import { displayNameOk } from "../shared/api.ts";
import { api } from "./api.ts";
import { openRoom } from "./actions.ts";
import { clientId, saveName, savedName } from "./identity.ts";
import { dismissNotice, set, useStore } from "./store.ts";
import { SiroAssistant, aiMode } from "./components/SiroAssistant.tsx";
import { ExportDialog } from "./components/ExportDialog.tsx";
import { FitLab } from "./components/FitLab.tsx";
import { History } from "./components/History.tsx";
import { Icon } from "./components/Icon.tsx";
import { Bat, Cobweb, GhostMascot } from "./components/Logo.tsx";
import { Inspector } from "./components/Inspector.tsx";
import { SceneTree } from "./components/SceneTree.tsx";
import { ShareDialog } from "./components/ShareDialog.tsx";
import { TopBar, Wordmark } from "./components/TopBar.tsx";
import { Viewport } from "./viewport/Viewport.tsx";

function roomIdFromPath(): string | null {
  const m = /^\/r\/([A-Za-z0-9_-]{10,32})\/?$/.exec(location.pathname);
  return m ? m[1] : null;
}

export function App() {
  const [roomId, setRoomId] = useState(roomIdFromPath());
  const [name, setName] = useState(savedName());
  const [joined, setJoined] = useState(false);
  useEffect(() => {
    const onPop = () => setRoomId(roomIdFromPath());
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  const go = (id: string) => {
    history.pushState(null, "", `/r/${id}`);
    setRoomId(id);
  };

  if (!roomId) return <Landing name={name} setName={setName} onCreated={(id) => { setJoined(true); go(id); }} />;
  if (!joined) return <JoinRoom roomId={roomId} name={name} setName={setName} onJoin={() => setJoined(true)} />;
  return <Workspace roomId={roomId} />;
}

function NameField({ name, setName }: { name: string; setName: (v: string) => void }) {
  return (
    <label className="text-field">
      <span>Your display name</span>
      <input autoFocus value={name} maxLength={32} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mina" data-testid="display-name" />
    </label>
  );
}

/** Landing backdrop: moon, drifting fog, a few bats, cobwebs. Decorative only (aria-hidden, no pointer events). */
function NightScene({ children }: { children: React.ReactNode }) {
  return (
    <main className="landing">
      <div className="night" aria-hidden="true">
        <div className="moon" />
        <div className="fog fog-a" />
        <div className="fog fog-b" />
        <Bat className="bat-1" />
        <Bat className="bat-2" />
        <Bat className="bat-3" />
        <Cobweb className="web-tl" />
        <Cobweb className="web-br" />
      </div>
      <div className="landing-stage">
        <GhostMascot size={92} />
        {children}
      </div>
    </main>
  );
}

function Landing({ name, setName, onCreated }: { name: string; setName: (v: string) => void; onCreated: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ok = displayNameOk(name);
  const create = async () => {
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      saveName(name);
      set({ me: { id: clientId(), name: name.trim() } });
      const state = await api.createRoom({ id: clientId(), name: name.trim() });
      onCreated(state.room.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create a room.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <NightScene>
      <div className="landing-card">
        <Wordmark />
        <h1>Describe a part. Shape it together.</h1>
        <p className="landing-lede">
          For makers designing a 3D-printed part that has to fit around a real object: a mount, cradle, holder or enclosure.
        </p>
        <ul className="landing-steps">
          <li><Icon name="ghost" /><span><strong>Enter the object’s real size</strong> and the space its cable or button needs. They become ghosts.</span></li>
          <li><Icon name="send" /><span><strong>Ask Siro for a part.</strong> You see a preview; nothing changes until you press Apply.</span></li>
          <li><Icon name="blocked" /><span><strong>Fit Lab measures every collision</strong> in millimetres and proposes the cutout that fixes it.</span></li>
          <li><Icon name="download" /><span><strong>Export STL or 3MF</strong> and build it with a teammate in the same room.</span></li>
        </ul>
        <form onSubmit={(e) => (e.preventDefault(), void create())}>
          <NameField name={name} setName={setName} />
          <button type="submit" className="btn btn-primary btn-large" disabled={!ok || busy} data-testid="create-room">
            <Icon name="bolt" /> {busy ? "Creating…" : "Create a room"}
          </button>
          {error && <p className="field-error" role="alert">{error}</p>}
        </form>
        <ServerMode />
      </div>
    </NightScene>
  );
}

/** Tells visitors and judges, before they start, whether prompts go to a real model on this server. */
function ServerMode() {
  const [ai, setAi] = useState<Parameters<typeof aiMode>[0]>(null);
  useEffect(() => {
    api.health().then((h) => setAi(h.ai)).catch(() => setAi(null));
  }, []);
  if (!ai) return null;
  const mode = aiMode(ai);
  return (
    <p className={`server-mode ai-mode-${mode.kind}`} data-testid="server-mode">
      <span className={`ai-mode ai-mode-${mode.kind}`}>{mode.chip}</span> {mode.kind === "fixture" ? "This server uses the offline demo planner: real geometry, scripted prompts." : mode.kind === "live" ? `Siro runs on ${ai.model}. Geometry, Fit Lab and export run on this server.` : "AI prompts are off here; the examples, inspector, Fit Lab and export still work."}
    </p>
  );
}

function JoinRoom({ roomId, name, setName, onJoin }: { roomId: string; name: string; setName: (v: string) => void; onJoin: () => void }) {
  const [roomName, setRoomName] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    api.room(roomId).then((s) => setRoomName(s.room.name)).catch(() => setMissing(true));
  }, [roomId]);
  const ok = displayNameOk(name);
  if (missing) {
    return (
      <NightScene>
        <div className="landing-card">
          <Wordmark />
          <h1>Room not found</h1>
          <p className="muted">The link may be mistyped, or the room was created on a different server.</p>
          <a className="btn btn-primary" href="/">Create a new room</a>
        </div>
      </NightScene>
    );
  }
  return (
    <NightScene>
      <div className="landing-card">
        <Wordmark />
        <h1>Join {roomName ? `“${roomName}”` : "the room"}</h1>
        <p className="muted">Choose the name your teammates will see next to your edits.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!ok) return;
            saveName(name);
            set({ me: { id: clientId(), name: name.trim() } });
            onJoin();
          }}
        >
          <NameField name={name} setName={setName} />
          <button type="submit" className="btn btn-primary btn-large" disabled={!ok} data-testid="join-room">
            Join room
          </button>
        </form>
      </div>
    </NightScene>
  );
}

function Workspace({ roomId }: { roomId: string }) {
  const drawer = useStore((s) => s.drawer);
  const notices = useStore((s) => s.notices);
  const loaded = useStore((s) => !!s.current);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    openRoom(roomId).catch((e) => setError(e instanceof Error ? e.message : "Could not open the room."));
  }, [roomId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && useStore.getState().drawer) set({ drawer: null });
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  if (error) {
    return (
      <NightScene>
        <div className="landing-card">
          <Wordmark />
          <h1>Could not open the room</h1>
          <p className="muted">{error}</p>
          <button className="btn btn-primary" onClick={() => location.reload()}>Try again</button>
        </div>
      </NightScene>
    );
  }
  return (
    <div className={`app${drawer ? ` drawer-${drawer}` : ""}`}>
      <a href="#prompt-input" className="skip-link">Skip to prompt</a>
      <TopBar />
      <div className="workspace">
        <aside className="left" aria-label="Scene">
          <SceneTree />
        </aside>
        <main className="center">
          {loaded ? <Viewport /> : <div className="viewport loading">Opening room…</div>}
        </main>
        <aside className="right" aria-label="Inspector and Fit Lab">
          <div className="panel">
            <Inspector />
            <FitLab />
          </div>
        </aside>
        {drawer && <button type="button" className="scrim" aria-label="Close panel" onClick={() => set({ drawer: null })} />}
      </div>
      <footer className="bottom history-only">
        <History />
      </footer>
      <SiroAssistant />
      <ExportDialog />
      <ShareDialog />
      <div className="toasts" aria-live="polite">
        {notices.map((n) => (
          <div key={n.id} className={`toast toast-${n.tone}${n.leaving ? " is-leaving" : ""}`} role={n.tone === "error" ? "alert" : "status"}>
            <Icon name={n.tone === "ok" ? "bolt" : n.tone === "error" ? "blocked" : n.tone === "warn" ? "warn" : "ghost"} className="toast-icon" />
            <div>
              {n.text}
              {n.action && <div className="small muted">{n.action}</div>}
            </div>
            <button type="button" className="icon-btn tiny" aria-label="Dismiss" onClick={() => dismissNotice(n.id)}>
              <Icon name="x" size={12} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
