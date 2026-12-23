// Keeps Notes/Checklist.md and Task App's checklist in step, when you turn that on. The file is what
// Interfacer shows; a sync brings in what changed in Task App and sends it what changed in the file.
// Each synced line ends with a short block id (`^tk-1a2b3c4d`), so a reworded line is still known.
// A Task App without the tools to reword or delete ticks the old item off instead. Due days and
// details stay in the file. See D34 in docs/decisions.md.
import {
  changeItem,
  checklistKey,
  parseChecklist,
  updateChecklist,
  withItem,
  withItemEdit,
} from "./checklist";
import type { Item } from "./checklist";
import { ymd } from "./agenda";
import { listMcpServers } from "./backend";
import { callTool, sourcesOf } from "./connectorData";
import { movedFrom } from "./homeNotes";

/** The longest item Task App takes. */
export const MAX_ITEM = 500;
/** Where the last agreed state is kept, between syncs and restarts. */
const STORE = "checklist-sync";

export interface Remote {
  id: string;
  text: string;
  done: boolean;
}

export interface SyncState {
  connection: string;
  /** The connector's address, so another server under the same name is matched afresh. */
  server?: string;
  /** The checklist file this is about: another chat folder has another file. */
  file: string;
  /** Items in both places, as they were when last agreed. */
  links: Record<string, { text: string; done: boolean; ref?: string }>;
  /** Task App items that are done there and not wanted in the file. */
  dropped: string[];
}

/** Which of Task App's optional tools there are. */
export interface Can {
  edit: boolean;
  remove: boolean;
}

export interface Plan {
  /** The file as it should be now. */
  text: string;
  state: SyncState;
  /** Ticks to send; `drop` for an item that left the file. */
  ticks: { id: string; done: boolean; text: string; drop?: boolean }[];
  /** New words to send. */
  edits: { id: string; text: string }[];
  /** Items that left the file, to delete. */
  removes: { id: string; text: string }[];
  /** Items to add to Task App. */
  adds: string[];
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/** The line as written, without its block id. */
const written = (item: Item) =>
  item.ref ? item.raw.slice(0, item.raw.lastIndexOf(`^${item.ref}`)) : item.raw;
const says = (item: Item, text: string) =>
  oneLine(item.text) === oneLine(text) || oneLine(written(item)) === oneLine(text);
/** The words to send for a reworded line. A due day that is part of Task App's words stays. */
const newWords = (was: string, item: Item) =>
  /📅\s*\d{4}-\d{2}-\d{2}\s*$/.test(was) && item.due
    ? `${oneLine(item.text)} 📅 ${ymd(item.due)}`
    : oneLine(item.text);
/** The block id an item of Task App's gets in the file, the same on every computer. */
export const refOf = (id: string) => `tk-${id.replace(/[^A-Za-z0-9]/g, "").slice(0, 8)}`;
/** Nothing but the words of a line: safe to delete without losing anything you wrote. */
const isPlain = (item: Item) => !item.due && !item.notes && item.links.length === 0;

/** Works out what to change on each side. It changes nothing itself. */
export function reconcile(
  text: string,
  remote: Remote[],
  before: SyncState,
  can: Can = { edit: false, remove: false },
): Plan {
  let links = { ...before.links };
  let dropped = new Set(before.dropped);
  const there = new Map(remote.map((r) => [r.id, r]));
  const unused = parseChecklist(text);
  // Not one of the items known is there: you deleted them all, or the database is new. Lines are
  // then ticked off and kept, so nothing is lost from the file or made again in Task App.
  const known = [...Object.keys(links), ...dropped];
  const allGone = known.length > 1 && !known.some((id) => there.has(id));
  // An empty file where several open items were: it was lost, not cleared. Match afresh rather
  // than deleting everything.
  const lostFile = unused.length === 0 && Object.values(links).filter((l) => !l.done).length > 1;
  if (lostFile) {
    links = {};
    dropped = new Set();
  }

  const takeAt = (at: number) => (at < 0 ? undefined : unused.splice(at, 1)[0]);
  const take = (fits: (item: Item) => boolean, done: boolean) => {
    const same = unused.findIndex((i) => fits(i) && i.done === done);
    return takeAt(same < 0 ? unused.findIndex(fits) : same);
  };

  const ticks: Plan["ticks"] = [];
  const edits: Plan["edits"] = [];
  const removes: Plan["removes"] = [];
  const flips: Item[] = [];
  const changes: { item: Item; text?: string; ref?: string }[] = [];
  const deletions: Item[] = [];
  const appends: Remote[] = [];
  /** Gives a line its id, unless it has one that is nobody else's (yours, say). */
  const tag = (item: Item, ref: string) => {
    if (item.ref) return item.ref;
    changes.push({ item, ref });
    return ref;
  };

  // Ids first, for every link, so a line found by its words can't be one that belongs elsewhere.
  const found = new Map<string, Item>();
  for (const [id, link] of Object.entries(links)) {
    if (!link.ref) continue;
    // A copied line has the same id: the one still saying what was agreed is the item's.
    const same = unused.findIndex((i) => i.ref === link.ref && says(i, link.text));
    const item = takeAt(same < 0 ? unused.findIndex((i) => i.ref === link.ref) : same);
    if (item) found.set(id, item);
  }

  for (const [id, link] of Object.entries(links)) {
    const r = there.get(id);
    let item =
      found.get(id) ?? take((i) => says(i, link.text) || (!!r && says(i, r.text)), link.done);
    const reworded = !!item && !says(item, link.text) && !(r && says(item, r.text));
    if (r && item && reworded && !can.edit) {
      // It can't be told the new words: tick the old item off and add the line as a new one.
      unused.push(item);
      item = undefined;
    }
    if (!r) {
      // Gone from Task App.
      if (item) {
        if (can.remove && !allGone && isPlain(item)) deletions.push(item);
        else if (!item.done) flips.push(item);
      }
      delete links[id];
    } else if (!item) {
      if (can.remove) removes.push({ id, text: link.text });
      else if (r.done) {
        delete links[id];
        dropped.add(id);
      } else ticks.push({ id, done: true, text: link.text, drop: true });
    } else {
      let next = { ...link, ref: tag(item, link.ref ?? refOf(id)) };
      if (item.done !== link.done) {
        // Ticked in the file: that wins. The link moves on once Task App has it.
        if (r.done !== item.done) ticks.push({ id, done: item.done, text: link.text });
        else next.done = item.done;
      } else if (r.done !== link.done) {
        flips.push(item);
        next.done = r.done;
      }
      if (reworded) {
        // Reworded in the file: that wins too. Words too long for Task App stay in the file.
        const words = newWords(link.text, item);
        if (words.length <= MAX_ITEM) edits.push({ id, text: words });
      } else {
        const theirs = oneLine(r.text);
        if (theirs !== link.text && !says(item, r.text)) changes.push({ item, text: theirs });
        next = { ...next, text: theirs };
      }
      links[id] = next;
    }
  }

  for (const id of dropped) if (!there.has(id)) dropped.delete(id);

  for (const r of remote) {
    if (links[r.id]) continue;
    if (dropped.has(r.id)) {
      if (r.done) continue;
      // Unticked in Task App again: it comes back.
      dropped.delete(r.id);
    }
    const words = oneLine(r.text);
    const byRef = takeAt(unused.findIndex((i) => i.ref === refOf(r.id)));
    const item = byRef ?? take((i) => says(i, r.text), r.done);
    if (item) {
      links[r.id] = { text: words, done: r.done, ref: tag(item, refOf(r.id)) };
      // Found by its id with other words, and nothing remembered: the file's are what you see.
      const mine = newWords(words, item);
      if (!says(item, r.text) && can.edit && mine.length <= MAX_ITEM) {
        edits.push({ id: r.id, text: mine });
      }
      if (item.done !== r.done) {
        // Done on either side counts as done.
        if (item.done) ticks.push({ id: r.id, done: true, text: words });
        else {
          flips.push(item);
          links[r.id]!.done = true;
        }
      }
    } else if (!r.done && words) {
      appends.push(r);
      links[r.id] = { text: words, done: false, ref: refOf(r.id) };
    } else {
      // Done before it was ever in the file: not brought in.
      dropped.add(r.id);
    }
  }

  // Ticks keep a line's words and number, so they go first. Removals shift the lines below them,
  // so they go last, from the bottom up.
  let next = text;
  for (const item of flips) next = changeItem(next, item, "toggle");
  const byLine = new Map<number, { item: Item; text?: string; ref?: string }>();
  for (const c of changes) byLine.set(c.item.line, { ...byLine.get(c.item.line), ...c });
  for (const { item, ...change } of byLine.values()) next = withItemEdit(next, item, change);
  for (const item of deletions.sort((a, b) => b.line - a.line)) {
    // Its mark may just have changed, which removing doesn't look at.
    next = changeItem(next, item, "remove");
  }
  for (const r of appends) next = withItem(next, `${oneLine(r.text)} ^${refOf(r.id)}`);

  const adds = unused.filter((i) => !i.done && i.text.length <= MAX_ITEM).map((i) => i.text);
  return {
    text: next,
    state: { ...before, links, dropped: [...dropped] },
    ticks,
    edits,
    removes,
    adds,
  };
}

function load(connection: string, server: string | undefined, file: string): SyncState {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "null") as SyncState | null;
    if (
      saved &&
      saved.connection === connection &&
      (!server || !saved.server || saved.server === server) &&
      // The same file, or the one it was moved from.
      (saved.file === file || saved.file === movedFrom("Checklist")) &&
      saved.links &&
      Array.isArray(saved.dropped)
    ) {
      return { ...saved, file, server: server ?? saved.server };
    }
  } catch {
    // Unreadable: items are matched by their id or words again.
  }
  return { connection, server, file, links: {}, dropped: [] };
}

function save(state: SyncState) {
  try {
    localStorage.setItem(STORE, JSON.stringify(state));
  } catch {
    // No storage: items are matched by their text next time.
  }
}

const isRemote = (value: unknown): value is Remote => {
  const item = value as Partial<Remote> | null;
  return (
    !!item &&
    typeof item.id === "string" &&
    typeof item.text === "string" &&
    typeof item.done === "boolean"
  );
};

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface Synced {
  /** The file's text afterwards. */
  text: string;
  /** What couldn't be sent; it is tried again next time. */
  problems: string[];
}

async function once(): Promise<Synced | null> {
  const sources = await sourcesOf();
  const connection = sources.find((t) => t.tool === "list_checklist")?.connection;
  if (!connection) return null;
  const has = (tool: string) => sources.some((t) => t.connection === connection && t.tool === tool);
  const can = { edit: has("update_checklist_item"), remove: has("delete_checklist_item") };
  const found = await callTool(connection, "list_checklist", {});
  if (!Array.isArray(found) || !found.every(isRemote)) {
    throw new Error("Task App's answer couldn't be read. The list may be too long to load here.");
  }
  const file = await checklistKey();
  const servers = (await listMcpServers().catch(() => null)) ?? [];
  const entry = servers.find((s) => s.name === connection);
  const server = entry?.url || entry?.command || undefined;
  let plan!: Plan;
  let text = await updateChecklist((t) => {
    plan = reconcile(t, found, load(connection, server, file), can);
    return plan.text;
  });
  const { state } = plan;
  save(state);
  const problems: string[] = [];
  /** One change at a time, saving after each, so a stop halfway doesn't send anything twice. */
  const send = async (failed: string, work: () => Promise<void>) => {
    try {
      await work();
      save(state);
    } catch (e) {
      problems.push(`${failed}: ${reasonOf(e)}`);
    }
  };
  for (const tick of plan.ticks) {
    await send(`Couldn't update “${tick.text}” in ${connection}`, async () => {
      await callTool(connection, "set_checklist_item_done", { id: tick.id, done: tick.done });
      if (tick.drop) {
        delete state.links[tick.id];
        state.dropped.push(tick.id);
      } else state.links[tick.id] = { ...state.links[tick.id]!, done: tick.done };
    });
  }
  for (const change of plan.edits) {
    await send(`Couldn't reword “${change.text}” in ${connection}`, async () => {
      await callTool(connection, "update_checklist_item", change);
      state.links[change.id] = { ...state.links[change.id]!, text: change.text };
    });
  }
  for (const gone of plan.removes) {
    await send(`Couldn't delete “${gone.text}” from ${connection}`, async () => {
      await callTool(connection, "delete_checklist_item", { id: gone.id });
      delete state.links[gone.id];
    });
  }
  const added: { words: string; ref: string }[] = [];
  for (const words of plan.adds) {
    await send(`Couldn't add “${words}” to ${connection}`, async () => {
      const made = await callTool(connection, "add_checklist_item", { text: words });
      if (!isRemote(made)) throw new Error("Its answer couldn't be read.");
      const ref = refOf(made.id);
      state.links[made.id] = { text: oneLine(made.text), done: made.done, ref };
      added.push({ words, ref });
    });
  }
  if (added.length > 0) {
    text = await updateChecklist((t) => tagAdded(t, added, state));
    save(state);
  }
  return { text, problems };
}

/** Writes the ids of items just added onto their lines. */
function tagAdded(text: string, added: { words: string; ref: string }[], state: SyncState): string {
  // Lines that already belong to an item keep their id; one of your own is kept and remembered.
  const taken = new Set(
    Object.values(state.links)
      .map((l) => l.ref)
      .filter((ref) => !added.some((a) => a.ref === ref)),
  );
  let next = text;
  const used = new Set<number>();
  for (const { words, ref } of added) {
    const items = parseChecklist(next);
    // An id belongs to its first line; a later line with the same one is a copy and gets its own.
    const owned = (i: Item) =>
      !!i.ref && taken.has(i.ref) && items.find((other) => other.ref === i.ref)?.line === i.line;
    const item = items.find((i) => !used.has(i.line) && !i.done && i.text === words && !owned(i));
    if (!item) continue;
    used.add(item.line);
    next = withItemEdit(next, item, { ref });
  }
  return next;
}

let running: Promise<Synced | null> | null = null;
let again = false;

/**
 * Syncs once, or does nothing (null) if no connector has a checklist. A request made while one is
 * running makes it go round again, so two never overlap.
 */
export function syncChecklist(): Promise<Synced | null> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      let result: Synced | null;
      do {
        again = false;
        result = await once();
      } while (again);
      return result;
    } finally {
      running = null;
    }
  })();
  return running;
}
