// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ymd } from "../lib/agenda";
import { fakeFs } from "../test-support/fake-fs";
import TodayStrip from "./TodayStrip.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

const source = (connection: string, tool: string) => ({
  connection,
  tool,
  granted: true,
  available: true,
});

/** A backend with these sources; `answer` gives each call's result, or throws to fail it. */
function app(
  sources: ReturnType<typeof source>[],
  answer: (connection: string) => unknown,
  settings: Record<string, unknown> = {},
) {
  const asked: string[] = [];
  fakeFs(undefined, {
    settings,
    extra: (cmd, args) => {
      if (cmd === "floating_sources") return sources;
      if (cmd !== "floating_tool_call") return null;
      asked.push(args.connection as string);
      try {
        return { status: "ok", result: JSON.stringify(answer(args.connection as string)) };
      } catch (e) {
        return { status: "error", reason: String(e) };
      }
    },
  });
  return asked;
}

const task = (scope: string) => [
  { id: "1", identifier: "T-1", title: "Ship it", dueDate: ymd(new Date()), team: scope },
];
const taskApp = source("Task App", "list_issues");
const calendar = source("Google Calendar", "list_events");

describe("the Today strip", () => {
  it("says it couldn't read, not that there is nothing", async () => {
    app([calendar, taskApp], () => {
      throw new Error("timed out");
    });
    render(TodayStrip);
    expect(await screen.findByText("Couldn't read your calendar")).toBeTruthy();
    expect(screen.getByText("Couldn't read your tasks")).toBeTruthy();
    expect(screen.queryByText("No more events today")).toBeNull();
    expect(screen.queryByText("Nothing due today")).toBeNull();
  });

  it("counts what is due and doesn't ask GitHub", async () => {
    const asked = app([taskApp, source("GitHub", "search_issues")], () => task("Core"));
    render(TodayStrip);
    expect(await screen.findByText("1 due today")).toBeTruthy();
    expect(asked).not.toContain("GitHub");
  });

  it("lets you turn a calendar off", async () => {
    let saved: unknown;
    fakeFs(undefined, {
      extra: (cmd, args) => {
        if (cmd === "floating_sources")
          return [
            source("Apple Calendar", "calendar_events"),
            source("Apple Calendar", "calendar_calendars"),
          ];
        if (cmd === "save_hidden_calendars") return (saved = args.hidden);
        if (cmd !== "floating_tool_call") return null;
        const records =
          args.tool === "calendar_calendars" ? [{ title: "Holidays", source: "iCloud" }] : [];
        return { status: "ok", result: JSON.stringify({ records }) };
      },
    });
    localStorage.setItem("home-cache:widget:calendar", "old answer");
    render(TodayStrip);
    await fireEvent.click(await screen.findByRole("button", { name: "Choose calendars" }));
    await fireEvent.click(await screen.findByRole("switch", { name: "Holidays" }));
    await vi.waitFor(() => expect(saved).toEqual(["Holidays"]));
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await vi.waitFor(() => expect(localStorage.getItem("home-cache:widget:calendar")).toBeNull());
  });

  it("leaves out a team you hid", async () => {
    app([taskApp], () => task("Core"), { taskScopesHidden: ["Task App::Core"] });
    render(TodayStrip);
    expect(await screen.findByText("Nothing due today")).toBeTruthy();
  });
});
