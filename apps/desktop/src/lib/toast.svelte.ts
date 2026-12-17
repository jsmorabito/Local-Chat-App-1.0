// Short messages that appear for a moment and go away by themselves: "Skill created". ToastHost
// (mounted once in App) draws them. A message waits while you hover or focus it (WCAG 2.2.1), and
// an error stays until you dismiss it, since it may need to be read twice.

export interface Toast {
  id: number;
  message: string;
  tone: "info" | "success" | "danger";
}

export const toasts = $state<{ list: Toast[] }>({ list: [] });
let next = 1;
const timers = new Map<
  number,
  { handle: ReturnType<typeof setTimeout>; left: number; at: number }
>();

function start(id: number, ms: number) {
  timers.set(id, { handle: setTimeout(() => dismiss(id), ms), left: ms, at: Date.now() });
}

/**
 * Shows a message. It goes after `ms` (4 seconds by default), or stays when `ms` is 0, as errors
 * do unless told otherwise. Returns its id, so `dismiss` can take it back sooner.
 */
export function toast(
  message: string,
  options: { tone?: Toast["tone"]; ms?: number } = {},
): number {
  const id = next++;
  const tone = options.tone ?? "info";
  toasts.list.push({ id, message, tone });
  const ms = options.ms ?? (tone === "danger" ? 0 : 4000);
  if (ms > 0) start(id, ms);
  return id;
}

export function dismiss(id: number) {
  const t = timers.get(id);
  if (t) clearTimeout(t.handle);
  timers.delete(id);
  toasts.list = toasts.list.filter((x) => x.id !== id);
}

/** Holds a message's countdown while it is hovered or focused. */
export function pause(id: number) {
  const t = timers.get(id);
  if (!t) return;
  clearTimeout(t.handle);
  t.left -= Date.now() - t.at;
}

export function resume(id: number) {
  const t = timers.get(id);
  if (t) start(id, Math.max(t.left, 1000));
}
