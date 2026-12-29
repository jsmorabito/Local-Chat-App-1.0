// What you pinned to the Pinned widget on Home and the Dashboard. The list is kept in settings,
// with enough of each thing to draw its card without reading it again.
import { getSettings, saveSettings } from "./backend";

export type PinKind = "chat" | "project" | "artifact" | "task" | "link";

export interface Pin {
  kind: PinKind;
  /**
   * What it is: a chat's or artifact's key, a project's "<library id>/<folder>", a task's key, or
   * a link's address.
   */
  ref: string;
  /** Its name when you pinned it, shown if it can't be read now. */
  title: string;
  /** The line under the name: where it comes from. */
  detail?: string;
  /** A chat's own id, which finds it again after it is renamed or moved. */
  id?: string;
  /** A name you gave the card, shown instead of the thing's own. */
  label?: string;
  /** Where a task opens. */
  url?: string;
}

const KINDS: PinKind[] = ["chat", "project", "artifact", "task", "link"];

/** The saved list, without anything that isn't a pin. */
export function parsePins(value: unknown): Pin[] {
  if (!Array.isArray(value)) return [];
  const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const seen = new Set<string>();
  const out: Pin[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const { kind, ref, title, detail, id, url, label } = entry as Record<string, unknown>;
    if (!KINDS.includes(kind as PinKind) || !text(ref) || !text(title)) continue;
    const pin: Pin = { kind: kind as PinKind, ref: ref as string, title: title as string };
    if (text(detail)) pin.detail = detail as string;
    if (text(id)) pin.id = id as string;
    if (text(url)) pin.url = url as string;
    if (text(label)) pin.label = label as string;
    if (seen.has(pinKey(pin))) continue;
    seen.add(pinKey(pin));
    out.push(pin);
  }
  return out;
}

export const pinKey = (pin: Pick<Pin, "kind" | "ref">) => `${pin.kind}:${pin.ref}`;

/** The pins with `pin` added at the end, or taken out if it was there. */
export function toggled(pins: Pin[], pin: Pin): Pin[] {
  const key = pinKey(pin);
  return pins.some((p) => pinKey(p) === key)
    ? pins.filter((p) => pinKey(p) !== key)
    : [...pins, pin];
}

/** The pins with the one at `key` moved by `by` places, stopping at either end. */
export function moved(pins: Pin[], key: string, by: number): Pin[] {
  const from = pins.findIndex((p) => pinKey(p) === key);
  const to = Math.min(pins.length - 1, Math.max(0, from + by));
  if (from < 0 || from === to) return pins;
  const next = pins.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** An address you typed or pasted, if it is one that can be opened; "example.com" counts. */
export function addressFrom(typed: string): string | null {
  const text = typed.trim();
  if (!text || /\s/.test(text)) return null;
  const full = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(full);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    // A bare word isn't an address.
    if (full !== text && !/\.[a-z]{2,}$/i.test(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export async function loadPins(): Promise<Pin[]> {
  return parsePins((await getSettings()).settings.homePins);
}

/** Saves run one at a time, so two quick clicks can't undo each other. */
let saving: Promise<unknown> = Promise.resolve();

/** Changes the list as it is saved now, and returns the new one. */
export function updatePins(change: (pins: Pin[]) => Pin[]): Promise<Pin[]> {
  const next = saving.then(async () => {
    const { settings } = await getSettings();
    const pins = change(parsePins(settings.homePins));
    await saveSettings({ ...settings, homePins: pins });
    return pins;
  });
  saving = next.catch(() => {});
  return next;
}
