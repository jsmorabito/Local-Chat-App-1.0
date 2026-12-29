// What Home last showed, so it is there as soon as Home opens. The Home window is made anew each
// time, and asking your task apps and calendars takes a while: the saved answer is drawn first and
// replaced when the new one arrives. It is kept in this app's local storage, only for Home.

const PREFIX = "home-cache:";
/** Older than this is left out: it is more likely to mislead than to help. */
const KEPT_FOR = 7 * 24 * 60 * 60 * 1000;
/** The longest one entry can be, in characters, so one big answer can't fill the storage. */
const MAX_ENTRY = 500_000;

const onHome = () => location.hash === "#/home";

/** Takes out every entry that `drop` says to. */
function clear(drop: (saved: string) => boolean) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PREFIX) && drop(localStorage.getItem(key) ?? "")) {
      localStorage.removeItem(key);
    }
  }
}

const expired = (at: unknown) => typeof at !== "number" || Date.now() - at > KEPT_FOR;

/** What was kept under `name`, or null: nothing kept, too old, unreadable, or not on Home. */
export function lastShown<T>(name: string): T | null {
  if (!onHome()) return null;
  try {
    const text = localStorage.getItem(PREFIX + name);
    if (!text) return null;
    const saved = JSON.parse(text, (_, v: unknown) =>
      v && typeof v === "object" && "$date" in v ? new Date((v as { $date: string }).$date) : v,
    ) as { at: number; value: T };
    return expired(saved.at) ? null : saved.value;
  } catch {
    return null;
  }
}

/** Keeps `value` under `name` for the next time Home opens. Does nothing outside Home. */
export function keepShown(name: string, value: unknown) {
  if (!onHome()) return;
  try {
    const text = JSON.stringify({ at: Date.now(), value }, function (this: unknown, key, v) {
      // `v` is already a string for a date, so the date itself is read from its holder.
      const raw = (this as Record<string, unknown>)[key];
      return raw instanceof Date ? { $date: v as string } : (v as unknown);
    });
    if (text.length > MAX_ENTRY) return;
    try {
      localStorage.setItem(PREFIX + name, text);
    } catch {
      // Full: start again, since everything here can be read once more.
      clear(() => true);
      localStorage.setItem(PREFIX + name, text);
    }
  } catch {
    // Without it Home only takes longer to fill.
  }
}

/** Removes everything kept, for when a choice changes what may be shown. */
export function forgetShown() {
  clear(() => true);
}

/** Removes what is too old to be shown. */
export function forgetOld() {
  clear((text) => {
    try {
      return expired((JSON.parse(text) as { at?: unknown }).at);
    } catch {
      return true;
    }
  });
}
