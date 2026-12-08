// Links from a checklist item to a web page or a task in another app. They are kept as plain
// web addresses, so a link to a Linear issue is just that issue's address.
export interface LinkInfo {
  url: string;
  /** Short text for it: `PRO-268` for a Linear issue, `repo#12` for a GitHub one, else the site. */
  label: string;
  /** The app it points into, when it is one of the known ones. */
  app: "Linear" | "GitHub" | null;
}

/** An address from what was typed: `https://` is added when missing. Null if it isn't one. */
export function cleanLink(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(full);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname.includes(".") && url.hostname !== "localhost") return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function describeLink(url: string): LinkInfo {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { url, label: url, app: null };
  }
  const host = u.hostname.replace(/^www\./, "");
  const linear = /^\/[^/]+\/issue\/([A-Za-z0-9]+-\d+)/.exec(u.pathname);
  if (host === "linear.app" && linear)
    return { url, label: linear[1]!.toUpperCase(), app: "Linear" };
  const gh = /^\/([^/]+)\/([^/]+)\/(?:issues|pull)\/(\d+)/.exec(u.pathname);
  if (host === "github.com" && gh) return { url, label: `${gh[2]}#${gh[3]}`, app: "GitHub" };
  return { url, label: host, app: null };
}
