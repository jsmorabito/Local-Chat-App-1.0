// A reply's tool calls fold into one line, each call said in plain words.
import type { Part, ToolPart } from "@local-chat/chat-format";
import { describe, expect, it } from "vitest";
import { describeCall, groupReply, summarize, thinkingAfterTools, wasRetried } from "./toolSummary";

function call(name: string, input: unknown, meta: ToolPart["meta"] = { status: "ok" }): ToolPart {
  return { type: "tool", name, input, meta };
}
const text = (t: string): Part => ({ type: "text", text: t });

describe("grouping a reply", () => {
  it("gathers each run of calls, ignoring blank text between them", () => {
    const a = call("search_notes", { query: "apollo" });
    const b = call("read_note", { path: "Notes/Apollo.md" });
    const c = call("delete_note", { path: "x.md" });
    const items = groupReply([text("Looking."), a, text("\n\n"), b, text("Found it."), c]);
    expect(items).toEqual([
      { kind: "text", key: 0, text: "Looking." },
      { kind: "tools", key: 1, calls: [a, b] },
      { kind: "text", key: 4, text: "Found it." },
      { kind: "tools", key: 5, calls: [c] },
    ]);
  });
});

describe("knowing when the model is thinking between tools", () => {
  it("is while finished calls are the last thing in the reply", () => {
    expect(thinkingAfterTools([text("Looking."), call("search_notes", {})])).toBe(true);
    expect(thinkingAfterTools([call("search_notes", {}), text("\n")])).toBe(true);
  });

  it("isn't while a call runs, or once it's writing again", () => {
    const running = call("delete_note", {}, { status: "pending" });
    expect(thinkingAfterTools([call("search_notes", {}), running])).toBe(false);
    expect(thinkingAfterTools([call("search_notes", {}), text("Done.")])).toBe(false);
  });
});

describe("saying what a call did", () => {
  it("uses plain words and the note's name", () => {
    expect(describeCall(call("delete_note", { path: "Chats/hey-whats-up.md" }))).toBe(
      "Deleted hey-whats-up",
    );
    expect(describeCall(call("search_notes", { query: "apollo" }), true)).toBe(
      "Searching notes for “apollo”",
    );
    expect(describeCall(call("move_note", { from: "a/One.md", to: "b/Two.md" }))).toBe(
      "Moved One to Two",
    );
    expect(describeCall(call("list_notes", {}))).toBe("Listed notes");
    expect(describeCall(call("search_chats", { query: "trip to Rome" }))).toBe(
      "Searched past chats for “trip to Rome”",
    );
    expect(describeCall(call("search_chats", {}), true)).toBe("Searching past chats");
    expect(describeCall(call("memory", { action: "add" }), true)).toBe("Updating memory");
    expect(describeCall(call("delegate", { task: "Read the Apollo notes" }), true)).toBe(
      "Handing a task to a helper “Read the Apollo notes”",
    );
    expect(describeCall(call("add_schedule", { name: "Monday summary" }))).toBe(
      "Added a schedule “Monday summary”",
    );
    expect(describeCall(call("save_skill", { name: "Weekly report" }))).toBe(
      "Saved the skill “Weekly report”",
    );
    expect(describeCall(call("close_window", {}))).toBe("Closed the window");
  });

  it("says what a background command did", () => {
    expect(describeCall(call("process_start", { command: "npm run dev" }), true)).toBe(
      "Starting in the background “npm run dev”",
    );
    expect(describeCall(call("process_start", { command: "npm run dev" }))).toBe(
      "Started in the background “npm run dev”",
    );
    expect(describeCall(call("process_read", { id: "p1" }))).toBe("Read a background command");
    expect(describeCall(call("process_list", {}))).toBe("Listed background commands");
    expect(describeCall(call("process_stop", { id: "p1" }), true)).toBe(
      "Stopping a background command",
    );
  });

  it("names a tool it doesn't know by its name, in words", () => {
    expect(describeCall(call("create_issue", { title: "x" }))).toBe("Used create issue");
  });
});

describe("the run's one line", () => {
  it("says how long the run took", () => {
    const calls = [
      call(
        "search_notes",
        {},
        {
          status: "ok",
          time: "2026-11-24T10:00:00.000Z",
          ended: "2026-11-24T10:00:02.000Z",
        },
      ),
      call(
        "delete_note",
        {},
        {
          status: "ok",
          time: "2026-11-24T10:00:03.000Z",
          ended: "2026-11-24T10:00:08.400Z",
        },
      ),
    ];
    expect(summarize(calls)).toEqual({
      text: "Worked for 8 seconds",
      problems: "",
      working: false,
    });
  });

  it("counts the calls when older files have no end times", () => {
    expect(summarize([call("a", {}), call("b", {})]).text).toBe("Used 2 tools");
  });

  it("says what it's doing while a call is under way", () => {
    const calls = [
      call("search_notes", {}),
      call("delete_note", { path: "x.md" }, { status: "pending" }),
    ];
    expect(summarize(calls)).toMatchObject({ text: "Deleting x…", working: true });
  });

  it("keeps problems in view, but not a failure the model fixed by trying again", () => {
    const calls = [
      call("delete_note", { path: "wrong.md" }, { status: "error" }),
      call("delete_note", { path: "right.md" }, { status: "ok" }),
      call("run_command", { command: "ls" }, { status: "denied" }),
    ];
    expect(wasRetried(calls, 0)).toBe(false);
    // The same note again (even from another folder) is a retry; another note isn't.
    const fixed = [
      call("delete_note", { path: "Chats/hey.md" }, { status: "error" }),
      call("delete_note", { path: "LLM Chats/hey.md" }, { status: "ok" }),
    ];
    expect(wasRetried(fixed, 0)).toBe(true);
    expect(summarize(fixed).problems).toBe("");
    const other = [
      call("edit_note", { path: "A.md", find: "x" }, { status: "error" }),
      call("edit_note", { path: "B.md", find: "y" }, { status: "ok" }),
    ];
    expect(summarize(other).problems).toBe("1 failed");
    expect(wasRetried(calls, 2)).toBe(false);
    expect(summarize(calls).problems).toBe("1 failed · 1 denied");
    expect(summarize([call("edit_note", {}, { status: "error" })]).problems).toBe("1 failed");
  });
});
