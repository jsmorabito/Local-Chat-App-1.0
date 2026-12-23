import { describe, expect, it } from "vitest";
import { reconcile, type Remote, type SyncState } from "./checklistSync";

const empty: SyncState = { connection: "Task App", file: "f", links: {}, dropped: [] };
const all = { edit: true, remove: true };
const r = (id: string, text: string, done = false): Remote => ({ id, text, done });
const linked = (links: Record<string, [string, boolean]>, dropped: string[] = []): SyncState => ({
  ...empty,
  links: Object.fromEntries(
    Object.entries(links).map(([id, [text, done]]) => [id, { text, done, ref: `tk-${id}` }]),
  ),
  dropped,
});

describe("reconcile", () => {
  it("brings in new open items and sends the file's", () => {
    const plan = reconcile(
      "- [ ] Get gmail 📅 2026-12-12\n- [x] Old\n",
      [r("1", "Wrap gift"), r("2", "Long done", true)],
      empty,
    );
    expect(plan.text).toBe("- [ ] Get gmail 📅 2026-12-12\n- [x] Old\n- [ ] Wrap gift ^tk-1\n");
    expect(plan.adds).toEqual(["Get gmail"]);
    expect(plan.ticks).toEqual([]);
    expect(plan.state.dropped).toEqual(["2"]);
  });

  it("links the same words instead of making a second item", () => {
    const plan = reconcile("- [x] A\n- [ ] B\n", [r("1", "A"), r("2", "B", true)], empty);
    expect(plan.adds).toEqual([]);
    expect(plan.text).toBe("- [x] A ^tk-1\n- [x] B ^tk-2\n");
    expect(plan.ticks).toEqual([{ id: "1", done: true, text: "A" }]);
  });

  it("carries ticks both ways", () => {
    const state = linked({ "1": ["A", false], "2": ["B", false] });
    const plan = reconcile("- [x] A\n- [ ] B\n", [r("1", "A"), r("2", "B", true)], state);
    expect(plan.text).toBe("- [x] A ^tk-1\n- [x] B ^tk-2\n");
    expect(plan.ticks).toEqual([{ id: "1", done: true, text: "A" }]);
    // Not agreed until Task App has it, so a failed call is sent again.
    expect(plan.state.links["1"]!.done).toBe(false);
  });

  it("ticks off in Task App what left the file, and doesn't bring it back", () => {
    const state = linked({ "1": ["A", false] });
    const plan = reconcile("", [r("1", "A")], state);
    expect(plan.ticks).toEqual([{ id: "1", done: true, text: "A", drop: true }]);
    expect(plan.text).toBe("");
    const after = reconcile("", [r("1", "A", true)], linked({}, ["1"]));
    expect(after.text).toBe("");
    // Unticking it there brings it back.
    expect(reconcile("", [r("1", "A")], linked({}, ["1"])).text).toBe("- [ ] A ^tk-1\n");
  });

  it("ticks, and never removes, an item that is gone from Task App", () => {
    const state = linked({ "1": ["A", false], "2": ["B", false] });
    const plan = reconcile("- [ ] A\n  details\n- [ ] B\n", [r("2", "B")], state);
    expect(plan.text).toBe("- [x] A\n  details\n- [ ] B ^tk-2\n");
    expect(plan.adds).toEqual([]);
  });

  it("ticks lines off, and makes nothing again, when none of the known items are there", () => {
    const state = linked({ "1": ["A", false], "2": ["B", false] });
    const plan = reconcile("- [ ] A ^tk-1\n- [ ] B ^tk-2\n", [], state, all);
    expect(plan.text).toBe("- [x] A ^tk-1\n- [x] B ^tk-2\n");
    expect(plan.adds).toEqual([]);
  });

  it("doesn't take its own block id for a change to words that hold a due day", () => {
    const remote = [r("9", "Rent 📅 2026-12-01")];
    const first = reconcile("", remote, empty, all);
    expect(first.text).toBe("- [ ] Rent 📅 2026-12-01 ^tk-9\n");
    const second = reconcile(first.text, remote, first.state, all);
    expect(second.edits).toEqual([]);
    expect(second.text).toBe(first.text);
    // A new day in the file goes over with the words.
    const moved = reconcile(first.text.replace("12-01", "12-05"), remote, first.state, all);
    expect(moved.edits).toEqual([{ id: "9", text: "Rent 📅 2026-12-05" }]);
    // And new words from Task App don't end up with two days.
    const renamed = reconcile(first.text, [r("9", "Rent! 📅 2026-12-01")], first.state, all);
    expect(renamed.text).toBe("- [ ] Rent! 📅 2026-12-01 ^tk-9\n");
  });

  it("doesn't send words too long for Task App", () => {
    const state = linked({ "1": ["A", false] });
    const plan = reconcile(`- [ ] ${"x".repeat(501)} ^tk-1\n`, [r("1", "A")], state, all);
    expect(plan.edits).toEqual([]);
  });

  it("takes a rewording from Task App, keeping the due day", () => {
    const state = linked({ "1": ["A", false] });
    const plan = reconcile("- [ ] A 📅 2026-12-12\n", [r("1", "A, but better")], state);
    expect(plan.text).toBe("- [ ] A, but better 📅 2026-12-12 ^tk-1\n");
    expect(plan.adds).toEqual([]);
  });

  it("treats a rewording in the file as a new item when Task App can't reword", () => {
    const plan = reconcile("- [ ] A2\n", [r("1", "A")], linked({ "1": ["A", false] }));
    expect(plan.ticks).toEqual([{ id: "1", done: true, text: "A", drop: true }]);
    expect(plan.adds).toEqual(["A2"]);
  });

  it("rewords the same item when Task App can", () => {
    const state = linked({ "1": ["A", false] });
    const plan = reconcile("- [ ] A2 ^tk-1\n", [r("1", "A")], state, all);
    expect(plan.edits).toEqual([{ id: "1", text: "A2" }]);
    expect(plan.adds).toEqual([]);
    expect(plan.text).toBe("- [ ] A2 ^tk-1\n");
    // Remembered as before until Task App has it, so a failed call is sent again.
    expect(plan.state.links["1"]!.text).toBe("A");
  });

  it("deletes what left the file, and removes plain lines gone from Task App", () => {
    const state = linked({ "1": ["A", false], "2": ["B", false], "3": ["C", false] });
    const file = "- [ ] B ^tk-2\n  keep me\n- [ ] C ^tk-3\n";
    const gone = reconcile(file, [r("1", "A"), r("2", "B"), r("3", "C")], state, all);
    expect(gone.removes).toEqual([{ id: "1", text: "A" }]);
    const theirs = reconcile(`- [ ] A ^tk-1\n${file}`, [r("1", "A")], state, all);
    // B has details, so it is ticked and kept; C has none, so it goes.
    expect(theirs.text).toBe("- [ ] A ^tk-1\n- [x] B ^tk-2\n  keep me\n");
    expect(theirs.adds).toEqual([]);
  });

  it("brings the items back, and deletes nothing, when the file has gone", () => {
    const state = linked({ "1": ["A", false], "2": ["B", false] });
    const plan = reconcile("", [r("1", "A"), r("2", "B")], state, all);
    expect(plan.removes).toEqual([]);
    expect(plan.text).toBe("- [ ] A ^tk-1\n- [ ] B ^tk-2\n");
  });

  it("finds a line by its id when nothing is remembered", () => {
    const plan = reconcile("- [ ] A2 ^tk-1\n", [r("1", "A")], empty, all);
    expect(plan.edits).toEqual([{ id: "1", text: "A2" }]);
    expect(plan.adds).toEqual([]);
  });

  it("keeps a block id you wrote yourself", () => {
    const plan = reconcile("- [ ] A ^mine\n", [r("1", "A")], empty, all);
    expect(plan.text).toBe("- [ ] A ^mine\n");
    expect(plan.state.links["1"]!.ref).toBe("mine");
  });

  it("keeps two items with the same words apart", () => {
    const plan = reconcile("- [ ] A\n- [ ] A\n", [r("1", "A")], empty);
    expect(plan.adds).toEqual(["A"]);
  });
});
