// @vitest-environment jsdom
// Where the checklist and floating note are kept: the agent folder, moved there from the first chat folder.
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import { currentItem, parseChecklist, readChecklist, updateChecklist, withItem } from "./checklist";
import { movedFrom, noteLibrary } from "./homeNotes";

const libraries = [
  { id: "chats", label: "Chats", path: "/x/Chats" },
  { id: "agent", label: "Agent", path: "/x/Agent" },
];
const OLD = "chats/Notes/Checklist.md";
const NEW = "agent/Notes/Checklist.md";
function start(agentLibrary?: string) {
  const fs = fakeFs(libraries, {
    settings: agentLibrary ? { agentLibrary } : {},
    extra: (cmd, args) =>
      cmd === "trash_chat" ? fs.files.delete(`${args.library}/${args.path}`) : undefined,
  });
  return fs;
}

afterEach(() => {
  clearMocks();
  localStorage.clear();
});

describe("where the checklist is kept", () => {
  it("is the first chat folder until there is an agent folder", async () => {
    const fs = start();
    await updateChecklist((t) => withItem(t, "A"));
    expect(fs.files.get(OLD)).toBe("- [ ] A\n");
  });

  it("moves to the agent folder once, keeping everything in it", async () => {
    const fs = start("agent");
    const text = "- [ ] A 📅 2026-12-12 ^tk-1\n  details\n";
    fs.files.set(OLD, text);
    expect(await Promise.all([readChecklist(), readChecklist()])).toEqual([text, text]);
    expect(fs.files.get(NEW)).toBe(text);
    expect(fs.files.has(OLD)).toBe(false);
    expect(fs.calls.filter((c) => c.cmd === "create_chat")).toHaveLength(1);
  });

  it("moves the floating note the same way", async () => {
    const fs = start("agent");
    fs.files.set("chats/Notes/Floating note.md", "buy milk");
    expect(await noteLibrary("Floating note")).toBe("agent");
    expect(fs.files.get("agent/Notes/Floating note.md")).toBe("buy milk");
    expect(fs.files.has("chats/Notes/Floating note.md")).toBe(false);
  });

  it("follows the agent folder when you choose another", async () => {
    const settings: { agentLibrary: string } = { agentLibrary: "agent" };
    const fs = fakeFs([...libraries, { id: "other", label: "Other", path: "/x/Other" }], {
      settings,
      extra: (cmd, args) =>
        cmd === "trash_chat" ? fs.files.delete(`${args.library}/${args.path}`) : undefined,
    });
    await updateChecklist((t) => withItem(t, "A"));
    settings.agentLibrary = "other";
    expect(await readChecklist()).toBe("- [ ] A\n");
    expect(fs.files.has(NEW)).toBe(false);
    expect(movedFrom("Checklist")).toBe(NEW);
  });

  it("finds an open item again after a sync tags or moves its line", () => {
    const [item] = parseChecklist("- [ ] A\n");
    expect(currentItem("- [ ] B\n- [ ] A ^tk-1\n", item!)?.line).toBe(1);
    expect(currentItem("- [ ] A changed ^tk-1\n", item!)).toBeUndefined();
  });

  it("leaves both files alone when the agent folder already has one", async () => {
    const fs = start("agent");
    fs.files.set(OLD, "- [ ] old\n");
    fs.files.set(NEW, "- [ ] new\n");
    expect(await readChecklist()).toBe("- [ ] new\n");
    expect(fs.files.get(OLD)).toBe("- [ ] old\n");
  });
});
