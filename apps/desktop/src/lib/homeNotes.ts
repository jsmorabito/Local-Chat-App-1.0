// Where the app's own notes (the checklist and the floating note) are kept: Notes/ in your agent
// folder, or in your first chat folder until you choose one. See D35 in docs/decisions.md.
import { agentLibrary } from "./agentFolder";
import { chatLibraries, createChat, getSettings, readChat, trashChat } from "./backend";

export const NOTES_FOLDER = "Notes";
/** What a read of a file that isn't there reports (from the file system or the stand-in). */
export const MISSING = /no such (file|chat)|not found|os error 2\b/i;

/** The file's text, or null when there isn't one. */
export async function textAt(library: string, path: string): Promise<string | null> {
  try {
    return (await readChat(library, path)).text;
  } catch (e) {
    if (MISSING.test(String(e))) return null;
    throw e;
  }
}

/** One move of each note at a time, so two readers can't both copy it. */
const moving = new Map<string, Promise<void>>();

/** A small memory kept between windows and restarts; none where there is no storage. */
function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Notes then move only from the first chat folder.
  }
}

/** Where a note was copied from when it last moved, as `<library>/<path>`. */
export const movedFrom = (name: string) => recall(`note-moved:${name}`);

/**
 * A note follows the agent folder: from where it was last kept, or the first chat folder. If there
 * is one at the new place already, nothing moves.
 */
async function move(name: string, from: string, to: string): Promise<void> {
  const path = `${NOTES_FOLDER}/${name}.md`;
  if ((await textAt(to, path)) !== null) return;
  const old = await textAt(from, path);
  if (old === null) return;
  await createChat(to, NOTES_FOLDER, name, old);
  // To the folder's .trash. If that fails there are two copies, and only the new one is used.
  await trashChat(from, path, null, false).catch(() => {});
  remember(`note-moved:${name}`, `${from}/${path}`);
}

/** The library a note is kept in, having moved it there if need be; none without any folder. */
export async function noteLibrary(name: string): Promise<string | undefined> {
  const { settings } = await getSettings();
  const first = chatLibraries(settings.libraries)[0]?.id;
  const id = agentLibrary(settings)?.id ?? first;
  if (!id) return id;
  const last = recall(`note-home:${name}`);
  const from = settings.libraries.some((l) => l.id === last) ? last : first;
  if (from && from !== id) {
    let work = moving.get(name);
    if (!work) {
      remember(`note-moved:${name}`, null);
      work = move(name, from, id).finally(() => moving.delete(name));
      moving.set(name, work);
    }
    await work;
  }
  remember(`note-home:${name}`, id);
  return id;
}
