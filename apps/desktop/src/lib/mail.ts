// Reads Gmail's answer to `search_threads` for the Mail widget on Home. Everything here comes from
// email, so it is only ever shown as text, and links are opened only if they go to Gmail.

export interface MailThread {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  /** When the latest message was sent, in milliseconds. 0 if it doesn't say. */
  at: number;
  unread: boolean;
  /** How many messages the thread has. */
  count: number;
  /** The thread in Gmail. */
  url: string;
}

export const INBOX_URL = "https://mail.google.com/mail/u/0/#inbox";

type Json = Record<string, unknown>;

const object = (v: unknown): Json => (typeof v === "object" && v !== null ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Gmail writes snippets with HTML entities ("I&#39;m"). */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
    const hex = code[1] === "x" || code[1] === "X";
    const point = parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10);
    return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });
}

const gmailUrl = (url: string) => (url.startsWith("https://mail.google.com/") ? url : INBOX_URL);

/** The threads in an answer. An answer that isn't Gmail's (an error in words) throws it. */
export function parseThreads(answer: unknown): MailThread[] {
  if (typeof answer !== "object" || answer === null) {
    throw new Error(text(answer) || "Gmail's answer couldn't be read.");
  }
  return list(object(answer).threads).flatMap((raw) => {
    const thread = object(raw);
    const messages = list(thread.messages).map(object);
    // The one sent last, whatever order they come in.
    const time = (m: Json) => Date.parse(text(m.date)) || 0;
    const latest = [...messages].sort((a, b) => time(b) - time(a))[0];
    const id = text(thread.id);
    if (!id || !latest) return [];
    const sender = text(latest.sender);
    const named = list(latest.addressDisplayNames)
      .map(object)
      .find((n) => n.emailAddress === sender);
    return [
      {
        id,
        from: text(named?.displayName) || sender || "Unknown sender",
        subject: text(latest.subject) || "(no subject)",
        snippet: decodeEntities(text(latest.snippet)),
        at: time(latest),
        unread: messages.some((m) => list(m.labelIds).includes("UNREAD")),
        count: Number(thread.messageCount) || messages.length,
        url: gmailUrl(text(thread.viewUrl) || text(latest.viewUrl)),
      },
    ];
  });
}

/** The ids of the threads in an answer. */
export function threadIds(answer: unknown): Set<string> {
  return new Set(list(object(answer).threads).map((t) => text(object(t).id)));
}

/** The time today, otherwise the day. */
export function mailDate(at: number, now = new Date()): string {
  if (!at) return "";
  const when = new Date(at);
  if (when.toDateString() === now.toDateString()) {
    return when.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  return when.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(when.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}
