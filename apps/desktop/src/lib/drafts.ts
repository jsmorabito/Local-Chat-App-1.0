// Unsent messages, by chat key ("new" for a chat without a file yet). They live outside the
// chat view, which is re-created when the route changes: attaching a file to a new chat
// creates its file and opens it, and the text typed so far must come along.
import type { AttachmentInfo } from "./backend";

export interface Draft {
  text: string;
  attachments: AttachmentInfo[];
}

export const NEW_CHAT = "new";
const drafts = new Map<string, Draft>();

export function getDraft(key: string): Draft {
  const d = drafts.get(key);
  return d ? { text: d.text, attachments: [...d.attachments] } : { text: "", attachments: [] };
}

export function setDraft(key: string, draft: Draft): void {
  if (!draft.text && draft.attachments.length === 0) drafts.delete(key);
  else drafts.set(key, { text: draft.text, attachments: [...draft.attachments] });
}

export function clearDraft(key: string): void {
  drafts.delete(key);
}

/** Move a draft to another key (a new chat got its file). */
export function moveDraft(from: string, to: string): void {
  const d = drafts.get(from);
  drafts.delete(from);
  if (d) drafts.set(to, d);
}
