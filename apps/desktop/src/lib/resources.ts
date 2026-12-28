// A project's links, such as its design files. Its note keeps each as a Markdown link, which
// keeps the title with the address. Obsidian's properties show it as text, not as a link.

export interface Resource {
  url: string;
  title: string;
}

/** A web address from what you typed (`https://` is added if you left it out), else null. */
export function webAddress(text: string): string | null {
  const raw = text.trim();
  if (!raw || /\s/.test(raw)) return null;
  // `host:9001` is a host and a port, not a scheme.
  const schemed = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i.test(raw);
  const local = /^(localhost|127\.0\.0\.1)(?=[:/?#]|$)/i.test(raw);
  const ported = /^[^/?#]+:\d+(?:[/?#]|$)/.test(raw);
  try {
    // A server on this computer rarely has a certificate.
    const url = new URL(schemed ? raw : `${local ? "http" : "https"}://${raw}`);
    if (!/^https?:$/.test(url.protocol)) return null;
    // One word alone is more likely a slip than a host.
    if (!(url.hostname.includes(".") || local || schemed || ported)) return null;
    // A bracket would end the Markdown link early.
    return url.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
  } catch {
    return null;
  }
}

/** What a link is called when you didn't name it. */
const siteName = (url: string) => new URL(url).hostname.replace(/^www\./, "");

/** One line of the note's list, or null if it isn't a web link. */
export function parseResource(line: string): Resource | null {
  const m = /^\[(.*)\]\((.*)\)$/.exec(line.trim());
  const url = webAddress(m ? m[2]! : line);
  return url ? { url, title: m?.[1]?.trim() || siteName(url) } : null;
}

export function writeResource({ url, title }: Resource): string {
  const name = title.replace(/[[\]\r\n]+/g, " ").trim() || siteName(url);
  return `[${name}](${url})`;
}
