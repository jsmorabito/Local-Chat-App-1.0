// Three-way merge of chats (build plan task 3.3): `base` is what the app last read or wrote,
// `ours` is the app's version, `theirs` is what is on disk now (edited by Obsidian, the plugin
// or a sync tool). Nothing is lost: when both sides changed the same thing differently, the
// disk version wins in the merged file and the caller saves ours as a conflict copy.
import type { Chat, ChatFields, Message } from "@local-chat/chat-format";

export interface MergeResult {
  merged: Chat;
  /** What both sides changed differently, for the user (empty when the merge is clean). */
  conflicts: string[];
}

/** Version 1 keys an older plugin drops when it saves (chat-format.md §9); restored on merge. */
const V1_KEYS = new Set<keyof ChatFields>([
  "chatFormat",
  "id",
  "permissionMode",
  "projectId",
  "systemPrompt",
  "branch",
]);

const FIELD_NAMES: (keyof ChatFields)[] = [
  "type",
  "title",
  "created",
  "updated",
  "model",
  "provider",
  "tags",
  "project",
  "agent",
  "context",
  "localPaths",
  "chatFormat",
  "id",
  "permissionMode",
  "projectId",
  "systemPrompt",
  "branch",
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What makes a message different, ignoring raw-source bookkeeping. */
function signature(m: Message): string {
  return JSON.stringify([
    m.role,
    m.text,
    m.meta ?? null,
    m.modelLabel ?? null,
    m.skill ?? null,
    m.toolSummary ?? null,
  ]);
}

/** Stable keys: the message id, or role + text (numbered) for version 0 messages. */
function keyed(messages: Message[]): Map<string, Message> {
  const out = new Map<string, Message>();
  const seen = new Map<string, number>();
  for (const m of messages) {
    let key = m.meta?.id;
    if (typeof key !== "string") {
      const base = `${m.role}\u0000${m.text}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      key = `${base}\u0000${n}`;
    }
    out.set(key, m);
  }
  return out;
}

function mergeFields(
  base: ChatFields,
  ours: ChatFields,
  theirs: ChatFields,
  conflicts: string[],
): ChatFields {
  const out: ChatFields = { ...theirs };
  for (const f of FIELD_NAMES) {
    const b = base[f];
    const o = ours[f];
    const t = theirs[f];
    let value: unknown;
    if (same(o, b)) {
      // Only they changed it (or nobody did) — except a v1 key an older plugin dropped.
      value = t === undefined && b !== undefined && V1_KEYS.has(f) ? b : t;
    } else if (same(t, b) || same(o, t)) {
      value = o;
    } else if (f === "updated") {
      value = String(o ?? "") > String(t ?? "") ? o : t;
    } else {
      value = t;
      conflicts.push(`“${f}” was changed both here and on disk`);
    }
    if (value === undefined) delete (out as Record<string, unknown>)[f];
    else (out as Record<string, unknown>)[f] = value;
  }
  return out;
}

function mergeMessages(
  base: Message[],
  ours: Message[],
  theirs: Message[],
  conflicts: string[],
): Message[] {
  const b = keyed(base);
  const o = keyed(ours);
  const t = keyed(theirs);
  const out: Message[] = [];

  for (const [key, theirMsg] of t) {
    const baseMsg = b.get(key);
    const ourMsg = o.get(key);
    if (!baseMsg) {
      out.push(theirMsg); // new on disk
      continue;
    }
    const theyChanged = signature(theirMsg) !== signature(baseMsg);
    if (!ourMsg) {
      // We deleted it: honour that unless they changed it meanwhile.
      if (theyChanged) out.push(theirMsg);
      continue;
    }
    const weChanged = signature(ourMsg) !== signature(baseMsg);
    if (weChanged && !theyChanged) out.push(ourMsg);
    else {
      if (weChanged && theyChanged && signature(ourMsg) !== signature(theirMsg)) {
        conflicts.push("A message was edited both here and on disk");
      }
      out.push(theirMsg);
    }
  }

  for (const [key, ourMsg] of o) {
    if (t.has(key)) continue;
    const baseMsg = b.get(key);
    if (!baseMsg) {
      out.push(ourMsg); // new here: goes after everything on disk
    } else if (signature(ourMsg) !== signature(baseMsg)) {
      conflicts.push("A message edited here was deleted on disk");
    }
  }
  return out;
}

export function mergeChats(base: Chat, ours: Chat, theirs: Chat): MergeResult {
  const conflicts: string[] = [];
  const fields = mergeFields(
    base.frontmatter.fields,
    ours.frontmatter.fields,
    theirs.frontmatter.fields,
    conflicts,
  );
  const messages = mergeMessages(
    base.body.messages,
    ours.body.messages,
    theirs.body.messages,
    conflicts,
  );
  const merged: Chat = {
    ...theirs,
    // A file the plugin rewrote is version 0 on disk; restoring v1 keys makes it v1 again.
    version: fields.chatFormat ?? theirs.version,
    frontmatter: { ...theirs.frontmatter, fields },
    body: { ...theirs.body, messages },
  };
  return { merged, conflicts };
}
