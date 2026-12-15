// @vitest-environment jsdom
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import TaskDialog from "./TaskDialog.svelte";

const TEAMS = [
  { key: "SOF", name: "Software", depth: 0 },
  { key: "INT", name: "Interfacer", depth: 1 },
];

describe("Create task dialog", () => {
  let calls: { tool: string; input: Record<string, unknown> }[];

  beforeEach(() => {
    localStorage.clear();
    calls = [];
    fakeFs(undefined, {
      extra: (cmd, args) => {
        if (cmd === "floating_sources")
          return [{ connection: "Task App", tool: "create_issue", granted: true, available: true }];
        if (cmd === "floating_tool_call") {
          const a = args as { tool: string; input: Record<string, unknown> };
          calls.push({ tool: a.tool, input: a.input });
          if (a.tool === "list_teams") return { status: "ok", result: JSON.stringify(TEAMS) };
          return {
            status: "ok",
            result: JSON.stringify({
              identifier: "INT-9",
              title: a.input.title,
              state: { name: "Backlog", type: "backlog" },
              url: "https://tasks.example/issue/INT-9",
            }),
          };
        }
        return null;
      },
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("starts from the highlighted line, asks for a team, and hands back the issue", async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    render(TaskDialog, { quote: "- slash menu\nwith commands", onClose: () => {}, onCreated });
    const title = (await screen.findByLabelText("Title")) as HTMLInputElement;
    expect(title.value).toBe("slash menu");
    expect((screen.getByLabelText("Description") as HTMLTextAreaElement).value).toBe(
      "with commands",
    );
    const team = (await screen.findByLabelText("Team")) as HTMLSelectElement;
    await waitFor(() => expect(team.options.length).toBe(3));
    // Triage isn't in the app's own list; it is added at the top.
    expect(team.options[0]!.textContent).toBe("Triage");
    await user.selectOptions(team, "INT");
    await user.selectOptions(screen.getByLabelText("Priority"), "High");
    await user.click(screen.getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(onCreated.mock.calls[0]![0].identifier).toBe("INT-9");
    expect(calls.at(-1)).toEqual({
      tool: "create_issue",
      input: {
        title: "slash menu",
        priority: 2,
        description: "with commands",
        assignee: "me",
        teamKey: "INT",
      },
    });
    // The team is remembered for next time.
    expect(localStorage.getItem("notes.taskTeam.Task App")).toBe("INT");
  });

  it("keeps Create off until the teams have loaded", async () => {
    render(TaskDialog, { quote: "x", onClose: () => {}, onCreated: () => {} });
    const create = (await screen.findByRole("button", {
      name: /Create task|Creating/,
    })) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    const team = (await screen.findByLabelText("Team")) as HTMLSelectElement;
    await waitFor(() => expect(team.options.length).toBe(3));
    await waitFor(() => expect(create.disabled).toBe(false));
  });

  it("makes an issue with no team when Triage is chosen", async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    render(TaskDialog, { quote: "look into this", onClose: () => {}, onCreated });
    const team = (await screen.findByLabelText("Team")) as HTMLSelectElement;
    await waitFor(() => expect(team.options.length).toBe(3));
    // It starts on the first real team, not Triage.
    await waitFor(() => expect(team.value).toBe("SOF"));
    await user.selectOptions(team, "@triage");
    await user.click(screen.getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(calls.at(-1)?.input).not.toHaveProperty("teamKey");
  });
});

describe("Create task dialog without a task app", () => {
  beforeEach(() => {
    fakeFs(undefined, { extra: (cmd) => (cmd === "floating_sources" ? [] : null) });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("says to connect one", async () => {
    render(TaskDialog, { quote: "x", onClose: () => {}, onCreated: () => {} });
    expect(await screen.findByText(/No task app is connected/)).toBeTruthy();
  });
});
