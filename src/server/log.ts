// Minimal structured logger. Provider errors and debugging details go here, never to clients.
type Level = "info" | "warn" | "error";

function write(level: Level, msg: string, data?: Record<string, unknown>) {
  if (process.env.LOG_SILENT === "1" && level !== "error") return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...data });
  if (level === "error") console.error(line);
  else console.log(line);
}

export const log = {
  info: (msg: string, data?: Record<string, unknown>) => write("info", msg, data),
  warn: (msg: string, data?: Record<string, unknown>) => write("warn", msg, data),
  error: (msg: string, data?: Record<string, unknown>) => write("error", msg, data),
};
