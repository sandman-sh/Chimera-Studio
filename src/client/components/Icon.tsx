// Workshop icon set: 24px grid, 1.8px stroke. Themed shapes only where they keep their meaning.
const PATHS: Record<string, string> = {
  fit: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  reset: "M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4",
  user: "M7 20v-8a5 5 0 0 1 10 0v8l-1.7-1.2L13.7 20 12 18.8 10.3 20l-1.6-1.2zM10.2 12.5h.01M13.8 12.5h.01",
  bolt: "M13 2L4.5 13.5h6.5L10 22l8.5-11.5H12z",
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.1 3.9M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2",
  share: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  // Coffin-shaped tray with a download arrow.
  download: "M9 2.5h6l3.5 5L16 21.5H8L5.5 7.5zM12 8v7M9.2 12.4L12 15.2l2.8-2.8",
  undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  // Wand with sparks: propose (cast) an edit.
  send: "M4 20L14.5 9.5M17 3v3M17 10v1.5M20.5 6.5H19M14.5 6.5H13M19.5 4l-1 1M14.5 9l1-1M19.5 9l-1-1",
  check: "M5 12.5l4.5 4.5L19 7",
  x: "M6 6l12 12M18 6L6 18",
  warn: "M12 3l10 18H2zM12 10v5M12 18v.5",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v3M12 19v3M2 12h3M19 12h3",
  box: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5",
  cylinder: "M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3zM5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6",
  sphere: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 2.5 4.5 5.5 4.5 9S15 18.5 12 21M12 3C9 5.5 7.5 8.5 7.5 12S9 18.5 12 21",
  cone: "M12 3L4.5 19M12 3l7.5 16M4.5 19c0 1.1 3.4 2 7.5 2s7.5-.9 7.5-2-3.4-2-7.5-2-7.5.9-7.5 2z",
  pipe: "M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3zM8 6c0-.7 1.8-1.3 4-1.3s4 .6 4 1.3-1.8 1.3-4 1.3S8 6.7 8 6zM5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6",
  torus: "M3 12c0-3.3 4-6 9-6s9 2.7 9 6-4 6-9 6-9-2.7-9-6zM8 12c0-1.1 1.8-2 4-2s4 .9 4 2-1.8 2-4 2-4-.9-4-2z",
  ghost: "M5.5 21V11a6.5 6.5 0 0 1 13 0v10l-2.2-1.6L14.2 21 12 19.4 9.8 21l-2.2-1.6zM9.8 11.5h.01M14.2 11.5h.01",
  compare: "M8 3v18M16 3v18M3 8h5M16 16h5",
  menu: "M4 7h16M4 12h16M4 17h16",
  sliders: "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M14 4v4M8 10v4M16 16v4",
  plus: "M12 5v14M5 12h14",
  // Tombstone for delete.
  trash: "M6 21V10a6 6 0 0 1 12 0v11zM4 21h16M12 9v6M9.5 11.5h5",
  clear: "M5 12.5l4.5 4.5L19 7",
  touching: "M4 12h6M14 12h6M10 7v10M14 7v10",
  // Two walls with a too-small gap between them: too close.
  too_close: "M5 5v14M19 5v14M8.5 12h7M8.5 12l2-2M8.5 12l2 2M15.5 12l-2-2M15.5 12l-2 2",
  gap: "M5 5v14M19 5v14M8.5 12h7M8.5 12l2-2M8.5 12l2 2M15.5 12l-2-2M15.5 12l-2 2",
  // Skull: blocked.
  blocked: "M12 3a7.5 7.5 0 0 0-7.5 7.5c0 2.6 1.2 4.4 2.8 5.5V20h9.4v-4c1.6-1.1 2.8-2.9 2.8-5.5A7.5 7.5 0 0 0 12 3zM8.6 11a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0M12.6 11a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0M10.5 20v-2M13.5 20v-2M11.3 15l.7-1.2.7 1.2",
  wand: "M4 20L14.5 9.5M17 3v3M17 10v1.5M20.5 6.5H19M14.5 6.5H13M19.5 4l-1 1M14.5 9l1-1M19.5 9l-1-1",
  flask: "M9.5 3h5M10.5 3v5.5L5.2 17.3A2.5 2.5 0 0 0 7.4 21h9.2a2.5 2.5 0 0 0 2.2-3.7L13.5 8.5V3M7.2 14.5h9.6",
  crystal: "M12 3.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM7 21h10M8.6 16.6L7 21M15.4 16.6L17 21M9.4 8.6a3 3 0 0 1 2.3-1.8",
  cauldron: "M4 10h16M5.5 10l1 7a3.5 3.5 0 0 0 3.5 3h4a3.5 3.5 0 0 0 3.5-3l1-7M8.5 6.5a1 1 0 1 0 2 0 1 1 0 1 0-2 0M12.5 4a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  history: "M12 7v5l3 2M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.5M3.5 4v4.5H8",
  chat: "M4 5h16v11H9l-5 4zM8 9h8M8 12h5",
  maximize: "M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4",
  restore: "M8 8V5h11v11h-3M5 8h11v11H5z",
  grip: "M8 7h.01M12 7h.01M16 7h.01M8 12h.01M12 12h.01M16 12h.01M8 17h.01M12 17h.01M16 17h.01",
  bat: "M12 9.5l-1-2.5-1 1.5C8 6.5 5 6 2.5 7c1.4.8 2 2 2 3.5-1.2-.4-2.5-.2-3.5.5 1.6.5 2.5 1.6 3 3 1.6-1 3.6-1 5 .2.9-1 2-1.4 3-1.2 1-.2 2.1.2 3 1.2 1.4-1.2 3.4-1.2 5-.2.5-1.4 1.4-2.5 3-3-1-.7-2.3-.9-3.5-.5 0-1.5.6-2.7 2-3.5-2.5-1-5.5-.5-7.5 1.5l-1-1.5z",
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, title, className = "" }: { name: string; size?: number; title?: string; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      className={`icon ${className}`}
    >
      {title && <title>{title}</title>}
      <path d={PATHS[name] ?? PATHS.x} />
    </svg>
  );
}

/** Status pill: colour + icon + word. Re-keyed on change so the change itself is visible. */
export function StatusBadge({ status, compact = false }: { status: "clear" | "too_close" | "touching" | "blocked"; compact?: boolean }) {
  const label = status === "blocked" ? "Blocked" : status === "touching" ? "Touching" : status === "too_close" ? "Too close" : "Clear";
  return (
    <span key={status} className={`status status-${status}${compact ? " is-compact" : ""}`}>
      <Icon name={status} size={compact ? 12 : 14} />
      <span>{label}</span>
    </span>
  );
}
