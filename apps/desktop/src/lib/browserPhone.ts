// Which sites the floating browser shows with their phone layout. You choose it per site with the
// phone button in the address field; the choice is kept on this computer, by host name.

const KEY = "local-chat.browser-phone-sites";

/** The site an address belongs to: its host name in lower case without a leading `www.`, or null. */
export function siteOf(address: string): string | null {
  try {
    const host = new URL(address).hostname.toLowerCase().replace(/^www\./, "");
    return host || null;
  } catch {
    return null;
  }
}

function read(): Record<string, boolean> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    return Object.fromEntries(
      Object.entries(saved).filter(
        (entry): entry is [string, boolean] => typeof entry[1] === "boolean",
      ),
    );
  } catch {
    return {};
  }
}

/** What you chose for `site`: true for the phone layout, false for desktop, null if you haven't. */
export function savedPhone(site: string | null): boolean | null {
  return site ? (read()[site] ?? null) : null;
}

/** Remembers your choice for `site`. */
export function savePhone(site: string, phone: boolean): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [site]: phone }));
  } catch {
    // Nowhere to keep it: the choice lasts until you leave the site.
  }
}
