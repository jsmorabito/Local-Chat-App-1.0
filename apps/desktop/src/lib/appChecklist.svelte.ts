// Task App's checklist, as the floating window's Checklist view shows it. A change is shown at once
// and taken back if the call fails. Calls run one at a time, in the order you made them, so the view
// stays within the app's call limits and a reload always includes the changes before it. The window
// keeps this while you switch views, so nothing still being saved is lost.
import { callTool, sourcesOf } from "./connectorData";

/** The longest item Task App takes. */
export const MAX_ITEM = 500;

/** For an answer that isn't the JSON expected. A very long list is cut off and reads like this. */
const UNREADABLE = "Task App's answer couldn't be read. The list may be too long to load here.";

export interface ChecklistRow {
  /** Stays the same while an item is being saved. */
  key: string;
  /** Task App's id; missing until it has saved the item. */
  id?: string;
  text: string;
  done: boolean;
}

interface Item {
  id: string;
  text: string;
  done: boolean;
}

const isItem = (value: unknown): value is Item => {
  const item = value as Partial<Item> | null;
  return (
    !!item &&
    typeof item === "object" &&
    typeof item.id === "string" &&
    typeof item.text === "string" &&
    typeof item.done === "boolean"
  );
};

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class AppChecklist {
  /** The connector that has the checklist: undefined until looked for, null if none does. */
  connection = $state<string | null | undefined>(undefined);
  /** Whether the list has been read since the connector was found. */
  loaded = $state(false);
  /** Why the last read failed. */
  loadError = $state<string | null>(null);
  /** Changes that were taken back, and why. */
  problems = $state<string[]>([]);
  /** What is in the add box, kept here so switching views doesn't lose it. */
  draft = $state("");

  /** What Task App last said. */
  private saved = $state<(Item & { key: string })[]>([]);
  /** Items typed or pasted that are still being saved. */
  private adding = $state<{ key: string; text: string }[]>([]);
  /** Ticks still being saved: the value asked for last, and how many calls are waiting. */
  private ticks = $state<Record<string, { done: boolean; waiting: number }>>({});

  private queue: Promise<unknown> = Promise.resolve();
  private reading: Promise<void> | null = null;
  private made = 0;

  /** Open items first, then done ones, each oldest first. */
  get rows(): ChecklistRow[] {
    const all: ChecklistRow[] = [
      ...this.saved.map((item) => ({ ...item, done: this.ticks[item.id]?.done ?? item.done })),
      ...this.adding.map((item) => ({ ...item, done: false })),
    ];
    return [...all.filter((r) => !r.done), ...all.filter((r) => r.done)];
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => {});
    return run;
  }

  /** Looks for the connector and reads the list. A read that hasn't started yet is shared. */
  load(): Promise<void> {
    this.reading ??= this.inTurn(async () => {
      this.reading = null;
      try {
        const tool = (await sourcesOf()).find((t) => t.tool === "list_checklist");
        this.connection = tool?.connection ?? null;
        if (!tool) {
          this.saved = [];
          this.loaded = false;
          this.loadError = null;
          return;
        }
        const found = await callTool(tool.connection, "list_checklist", {});
        if (!Array.isArray(found)) throw new Error(UNREADABLE);
        const keys = new Map(this.saved.map((i) => [i.id, i.key]));
        this.saved = found.filter(isItem).map((i) => ({
          id: i.id,
          text: i.text,
          done: i.done,
          key: keys.get(i.id) ?? i.id,
        }));
        this.loaded = true;
        this.loadError = null;
      } catch (e) {
        this.loadError = `Couldn't load your checklist: ${reasonOf(e)}`;
      }
    });
    return this.reading;
  }

  /** Adds one item. Resolves to false if it was taken back. */
  async add(text: string): Promise<boolean> {
    const connection = this.connection;
    if (!connection) return false;
    if (text.length > MAX_ITEM) {
      // In full: for a pasted line this message is the only place it is left.
      this.problems.push(`Couldn't add “${text}”: an item can be up to ${MAX_ITEM} characters.`);
      return false;
    }
    const key = `new-${++this.made}`;
    this.adding.push({ key, text });
    return this.inTurn(async () => {
      try {
        const item = await callTool(connection, "add_checklist_item", { text });
        if (!isItem(item)) throw new Error(UNREADABLE);
        this.saved.push({ id: item.id, text: item.text, done: item.done, key });
        return true;
      } catch (e) {
        this.problems.push(`Couldn't add “${text}”: ${reasonOf(e)}`);
        // Task App may have saved it and only the answer was lost: read the list to see.
        void this.load();
        return false;
      } finally {
        this.adding = this.adding.filter((i) => i.key !== key);
      }
    });
  }

  setDone(id: string, done: boolean): Promise<void> {
    const connection = this.connection;
    const item = this.saved.find((i) => i.id === id);
    if (!connection || !item) return Promise.resolve();
    this.ticks[id] = { done, waiting: (this.ticks[id]?.waiting ?? 0) + 1 };
    return this.inTurn(async () => {
      try {
        await callTool(connection, "set_checklist_item_done", { id, done });
        const now = this.saved.find((i) => i.id === id);
        if (now) now.done = done;
      } catch (e) {
        this.problems.push(
          `Couldn't ${done ? "tick off" : "untick"} “${item.text}”: ${reasonOf(e)}`,
        );
      } finally {
        const tick = this.ticks[id];
        if (tick && --tick.waiting === 0) delete this.ticks[id];
      }
    });
  }
}
