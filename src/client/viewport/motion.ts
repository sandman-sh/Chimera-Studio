// Shared motion helpers for the 3D scene.
const query = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

export function reducedMotion(): boolean {
  return !!query?.matches;
}

/** Strong ease-out, cubic-bezier(0.23, 1, 0.32, 1) approximated for per-frame decay. */
export function easeOut(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - c, 4);
}
