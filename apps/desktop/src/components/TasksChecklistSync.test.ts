// @vitest-environment jsdom
// The Tasks checklist kept in step with Task App's, with Task App answered by a stand-in.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import TasksPad from "./TasksPad.svelte";

const FILE = "lib-1/Notes/Checklist.md";
let fs: FakeFs;
let items: { id: string; text: string; done: boolean }[];
let failing: boolean;

let unreachable: boolean;
let reconnects: number;
let state: string;
const server = (state: string) => ({
  id: "s1",
  name: "Task App",
  enabled: true,
  status: { state, needsAuth: false, error: state === "failed" ? "Couldn't reach it" : null },
});

const extra = (cmd: string, args: Record<string, unknown>) => {
  if (cmd === "list_mcp_servers") return [server(state)];
  if (cmd === "reconnect_mcp_server") {
    reconnects++;
    state = unreachable ? "failed" : "connected";
    return [server(state)];
  }
  if (cmd === "floating_sources") {
    return ["list_checklist", "update_checklist_item", "delete_checklist_item"].map((tool) => ({
      connection: "Task App",
      tool,
      granted: true,
      available: true,
    }));
  }
  if (cmd !== "floating_tool_call") return null;
  const input = args.input as { id?: string; text?: string; done?: boolean };
  if (unreachable)
    return {
      status: "error",
      reason: "The MCP server failed: OAuth token refresh failed: Request failed",
    };
  if (failing && args.tool !== "list_checklist") return { status: "error", reason: "Offline" };
  let result: unknown = items;
  if (args.tool === "add_checklist_item") {
    const made = { id: `i${items.length + 1}`, text: input.text!, done: false };
    items.push(made);
    result = made;
  }
  if (args.tool === "set_checklist_item_done") {
    const item = items.find((i) => i.id === input.id)!;
    item.done = input.done!;
    result = item;
  }
  if (args.tool === "update_checklist_item") {
    const item = items.find((i) => i.id === input.id)!;
    item.text = input.text!;
    result = item;
  }
  if (args.tool === "delete_checklist_item") {
    items = items.filter((i) => i.id !== input.id);
    result = { id: input.id };
  }
  return { status: "ok", result: JSON.stringify(result) };
};

const start = (on: boolean) => {
  fs = fakeFs(undefined, { extra, settings: { taskChecklistSync: on } });
  fs.files.set(FILE, "- [ ] Get gmail\n");
};

beforeEach(() => {
  localStorage.clear();
  failing = false;
  unreachable = false;
  reconnects = 0;
  state = "connected";
  items = [{ id: "i1", text: "Wrap gift", done: false }];
});
afterEach(async () => {
  cleanup();
  await new Promise((r) => setTimeout(r, 20));
  clearMocks();
});

async function openLine() {
  const view = render(TasksPad, { addRequest: 0 });
  await screen.findByText("Get gmail");
  await view.rerender({ addRequest: 1 });
  return screen.findByRole<HTMLInputElement>("textbox", { name: "Add a task" });
}

describe("Tasks checklist synced with Task App", () => {
  it("leaves Task App alone while the switch is off", async () => {
    start(false);
    render(TasksPad, { addRequest: 0 });
    await screen.findByText("Get gmail");
    expect(screen.queryByText("Wrap gift")).toBeNull();
    expect(items).toHaveLength(1);
  });

  it("shows Task App's items, writes them to the file and sends the file's", async () => {
    start(true);
    render(TasksPad, { addRequest: 0 });
    expect(await screen.findByText("Wrap gift")).toBeTruthy();
    await waitFor(() => expect(items.map((i) => i.text)).toEqual(["Wrap gift", "Get gmail"]));
    await waitFor(() =>
      expect(fs.files.get(FILE)).toBe("- [ ] Get gmail ^tk-i2\n- [ ] Wrap gift ^tk-i1\n"),
    );
    // Ticked in Task App, then read again on coming back.
    items[0]!.done = true;
    await fireEvent.focus(window);
    await waitFor(() => expect(fs.files.get(FILE)).toContain("- [x] Wrap gift"));
  });

  it("sends ticks and new items, keeping the line open for the next one", async () => {
    start(true);
    const user = userEvent.setup();
    const input = await openLine();
    await screen.findByText("Wrap gift");
    await user.type(input, "One{Enter}");
    await waitFor(() => expect(items.map((i) => i.text)).toContain("One"));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Add a task" }));
    await fireEvent.paste(input, { clipboardData: { getData: () => "Two\r\n- [ ] Three\r\n" } });
    await waitFor(() => expect(items.map((i) => i.text)).toContain("Three"));
    expect(items.map((i) => i.text)).toContain("Two");
    await user.click(screen.getByRole("button", { name: "Tick off Wrap gift" }));
    await waitFor(() => expect(items[0]!.done).toBe(true));
  });

  it("rewords and deletes the item in Task App", async () => {
    start(true);
    const user = userEvent.setup();
    render(TasksPad, { addRequest: 0 });
    await waitFor(() => expect(fs.files.get(FILE)).toContain("Get gmail ^tk-i2"));
    // Reworded elsewhere, say in Obsidian, then read on coming back.
    fs.files.set(FILE, fs.files.get(FILE)!.replace("Get gmail", "Get the gmail"));
    await fireEvent.focus(window);
    await waitFor(() => expect(items.map((i) => i.text)).toContain("Get the gmail"));
    expect(items).toHaveLength(2);
    await user.click(await screen.findByRole("button", { name: "Actions for Wrap gift" }));
    await user.click(screen.getByRole("menuitem", { name: "Remove from checklist" }));
    await waitFor(() => expect(items.map((i) => i.text)).toEqual(["Get the gmail"]));
  });

  it("gives a copied line its own id", async () => {
    start(true);
    render(TasksPad, { addRequest: 0 });
    await waitFor(() => expect(fs.files.get(FILE)).toContain("Get gmail ^tk-i2"));
    fs.files.set(FILE, `${fs.files.get(FILE)}- [ ] Get gmail ^tk-i2\n`);
    await fireEvent.focus(window);
    await waitFor(() => expect(fs.files.get(FILE)).toContain("Get gmail ^tk-i3"));
    expect(items.map((i) => i.text)).toEqual(["Wrap gift", "Get gmail", "Get gmail"]);
  });

  it("keeps the change in the file and says why when Task App can't be told", async () => {
    start(true);
    failing = true;
    render(TasksPad, { addRequest: 0 });
    expect(await screen.findByText(/Couldn't add “Get gmail” to Task App: Offline/)).toBeTruthy();
    expect(fs.files.get(FILE)).toContain("- [ ] Get gmail");
  });

  it("offers to try again when Task App can't be reached, and recovers", async () => {
    start(true);
    unreachable = true;
    const user = userEvent.setup();
    render(TasksPad, { addRequest: 0 });
    expect(await screen.findByText("Can't reach Task App")).toBeTruthy();
    expect(screen.getAllByRole("alert")).toHaveLength(1);

    // Still down: the card stays.
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(reconnects).toBe(1));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();

    unreachable = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(await screen.findByText("Wrap gift")).toBeTruthy();
  });

  it("says so when Task App wasn't connected to begin with", async () => {
    // Not connected, so it offers no tools.
    fs = fakeFs(undefined, {
      settings: { taskChecklistSync: true },
      extra: (cmd) => {
        if (cmd === "floating_sources") return [];
        if (cmd === "list_mcp_servers") return [server("failed")];
        return null;
      },
    });
    fs.files.set(FILE, "- [ ] Get gmail\n");
    render(TasksPad, { addRequest: 0 });
    expect(await screen.findByText("Can't reach Task App")).toBeTruthy();
    expect(screen.getByText(/checklist changes are saved here/)).toBeTruthy();
    expect(screen.getByText("Get gmail")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
