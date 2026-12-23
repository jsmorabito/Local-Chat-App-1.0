// @vitest-environment jsdom
// The floating window's Checklist view, with Task App answered by a stand-in.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppChecklist } from "../lib/appChecklist.svelte";
import { fakeFs } from "../test-support/fake-fs";
import ChecklistPad from "./ChecklistPad.svelte";

let connected: boolean;
let failing: Set<string>;
let items: { id: string; text: string; done: boolean }[];
let calls: { tool: string; input: Record<string, unknown> }[];
/** Writes wait here while this is set, to see what shows before Task App answers. */
let hold: Promise<void> | null;
/** How many calls the app refuses as too fast, which it does by rejecting. */
let throttled: number;
/** Task App saves the item, but the answer is lost. */
let loseAnswer: boolean;
/** What `list_checklist` answers in place of the items. */
let listAnswer: string | null;
let inFlight: number;
let mostAtOnce: number;

const extra = async (cmd: string, args: Record<string, unknown>) => {
  if (cmd === "floating_sources") {
    return connected
      ? [{ connection: "Task App", tool: "list_checklist", granted: true, available: true }]
      : [];
  }
  if (cmd !== "floating_tool_call") return null;
  const tool = args.tool as string;
  const input = args.input as Record<string, unknown>;
  calls.push({ tool, input });
  if (throttled > 0) {
    throttled--;
    throw "This widget is asking for data too fast. Wait a moment.";
  }
  if (tool === "list_checklist" && listAnswer !== null) return { status: "ok", result: listAnswer };
  mostAtOnce = Math.max(mostAtOnce, ++inFlight);
  try {
    if (tool !== "list_checklist" && hold) await hold;
    if (failing.has(tool)) return { status: "error", reason: "Sign in again" };
    let result: unknown = items;
    if (tool === "add_checklist_item") {
      const made = { id: `i${items.length + 1}`, text: input.text as string, done: false };
      items.push(made);
      if (loseAnswer) return { status: "error", reason: "Timed out" };
      result = made;
    }
    if (tool === "set_checklist_item_done") {
      const item = items.find((i) => i.id === input.id)!;
      item.done = input.done as boolean;
      result = item;
    }
    return { status: "ok", result: JSON.stringify(result) };
  } finally {
    inFlight--;
  }
};

beforeEach(() => {
  connected = true;
  failing = new Set();
  items = [
    { id: "i1", text: "Old and done", done: true },
    { id: "i2", text: "Buy milk", done: false },
  ];
  calls = [];
  hold = null;
  throttled = 0;
  loseAnswer = false;
  listAnswer = null;
  inFlight = 0;
  mostAtOnce = 0;
  fakeFs(undefined, { extra });
});
afterEach(async () => {
  cleanup();
  await new Promise((r) => setTimeout(r, 20));
  clearMocks();
});

const show = () => render(ChecklistPad, { list: new AppChecklist() });
const box = () => screen.findByRole<HTMLInputElement>("textbox", { name: "Add an item" });
const texts = () => screen.queryAllByRole("listitem").map((li) => li.textContent?.trim());
const added = () =>
  calls.filter((c) => c.tool === "add_checklist_item").map((c) => c.input.text as string);
const tick = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
function holdWrites() {
  let release = () => {};
  hold = new Promise<void>((r) => (release = r));
  return () => {
    hold = null;
    release();
  };
}

describe("Checklist view", () => {
  it("says to connect or update Task App when nothing offers the list", async () => {
    connected = false;
    show();
    expect(await screen.findByText(/Connect Task App in Settings.*reconnect/s)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(calls).toEqual([]);
  });

  it("shows open items first, and adds several in a row without losing the cursor", async () => {
    const user = userEvent.setup();
    show();
    const input = await box();
    await waitFor(() => expect(texts()).toEqual(["Buy milk", "Old and done"]));
    expect(document.activeElement).toBe(input);
    const release = holdWrites();
    await user.keyboard("One{Enter}Two{Enter}");
    // Shown before Task App has answered.
    expect(texts()).toEqual(["Buy milk", "One", "Two", "Old and done"]);
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    release();
    await waitFor(() => expect(tick("One").disabled).toBe(false));
    await waitFor(() => expect(tick("Two").disabled).toBe(false));
    expect(added()).toEqual(["One", "Two"]);
    expect(mostAtOnce).toBe(1);
  });

  it("adds one item per pasted line, whichever line endings it has", async () => {
    const user = userEvent.setup();
    show();
    const input = await box();
    await user.type(input, "Get ");
    await fireEvent.paste(input, {
      clipboardData: { getData: () => "bread\r\neggs\n\n  jam  \r\n" },
    });
    await waitFor(() => expect(added()).toEqual(["Get bread", "eggs", "jam"]));
    expect(input.value).toBe("");
  });

  it("ticks an item at once and unticks it again", async () => {
    const user = userEvent.setup();
    show();
    await waitFor(() => expect(tick("Buy milk")).toBeTruthy());
    const release = holdWrites();
    await user.click(tick("Buy milk"));
    expect(tick("Buy milk").checked).toBe(true);
    release();
    await waitFor(() => expect(items[1]!.done).toBe(true));
    await user.click(tick("Buy milk"));
    await waitFor(() => expect(items[1]!.done).toBe(false));
    expect(tick("Buy milk").checked).toBe(false);
  });

  it("takes back a tick and an item that couldn't be saved, and says why", async () => {
    const user = userEvent.setup();
    failing = new Set(["add_checklist_item", "set_checklist_item_done"]);
    show();
    await waitFor(() => expect(tick("Buy milk")).toBeTruthy());
    await user.click(tick("Buy milk"));
    expect(await screen.findByText(/Couldn't tick off “Buy milk”: Sign in again/)).toBeTruthy();
    expect(tick("Buy milk").checked).toBe(false);
    await user.type(await box(), "Lost{Enter}");
    expect(await screen.findByText(/Couldn't add “Lost”: Sign in again/)).toBeTruthy();
    expect(texts()).toEqual(["Buy milk", "Old and done"]);
    expect((await box()).value).toBe("Lost");
  });

  it("waits and asks again when the app says it is asking too fast", async () => {
    const user = userEvent.setup();
    show();
    await waitFor(() => expect(texts()).toContain("Buy milk"));
    throttled = 1;
    await user.type(await box(), "Eggs{Enter}");
    await waitFor(() => expect(tick("Eggs").disabled).toBe(false), { timeout: 3000 });
    expect(added()).toEqual(["Eggs", "Eggs"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says so plainly when the list can't be read", async () => {
    listAnswer = '[{"id":"i1","text":"cut off';
    show();
    expect(await screen.findByText(/may be too long to load here/)).toBeTruthy();
    expect(screen.queryByText(/cut off/)).toBeNull();
  });

  it("shows an item that was saved although the answer was lost", async () => {
    const user = userEvent.setup();
    show();
    await waitFor(() => expect(texts()).toContain("Buy milk"));
    loseAnswer = true;
    await user.type(await box(), "Eggs{Enter}");
    expect(await screen.findByRole("checkbox", { name: "Eggs" })).toBeTruthy();
  });

  it("keeps a line that failed while you were on another view", async () => {
    const user = userEvent.setup();
    const list = new AppChecklist();
    const first = render(ChecklistPad, { list });
    await waitFor(() => expect(texts()).toContain("Buy milk"));
    failing = new Set(["add_checklist_item"]);
    const release = holdWrites();
    await user.type(await box(), "Lost{Enter}");
    first.unmount();
    release();
    await waitFor(() => expect(list.problems).toHaveLength(1));
    render(ChecklistPad, { list });
    await waitFor(async () => expect((await box()).value).toBe("Lost"));
  });

  it("shows a pasted line that is too long in full", async () => {
    show();
    const long = "x".repeat(600);
    await fireEvent.paste(await box(), { clipboardData: { getData: () => `ok\n${long}` } });
    expect(await screen.findByText(new RegExp(long))).toBeTruthy();
    await waitFor(() => expect(added()).toEqual(["ok"]));
  });

  it("keeps keyboard focus on a box that moves when ticked", async () => {
    items = [
      { id: "i1", text: "First", done: false },
      { id: "i2", text: "Second", done: false },
    ];
    const user = userEvent.setup();
    show();
    await waitFor(() => expect(texts()).toContain("First"));
    tick("First").focus();
    await user.keyboard(" ");
    await waitFor(() => expect(texts()).toEqual(["Second", "First"]));
    await waitFor(() => expect(document.activeElement).toBe(tick("First")));
  });

  it("reads the list again when the window gets focus", async () => {
    show();
    await waitFor(() => expect(texts()).toContain("Buy milk"));
    items.push({ id: "i9", text: "Added in Task App", done: false });
    await fireEvent.focus(window);
    expect(await screen.findByText("Added in Task App")).toBeTruthy();
  });
});
