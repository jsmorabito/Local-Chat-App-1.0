// @vitest-environment jsdom
// Settings › Floating window › New tasks: where Add a task saves.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import NewTaskSetting from "./NewTaskSetting.svelte";

afterEach(async () => {
  cleanup();
  await new Promise((r) => setTimeout(r, 20));
  clearMocks();
});

describe("New tasks setting", () => {
  it("offers the checklist and every task app that can make issues, and saves the choice", async () => {
    let saved: Record<string, unknown> | undefined;
    fakeFs(undefined, {
      extra: (cmd, args) => {
        if (cmd === "save_task_view") {
          saved = args;
          return null;
        }
        return cmd === "floating_sources"
          ? [{ connection: "Linear", tool: "save_issue", granted: true, available: true }]
          : null;
      },
    });
    render(NewTaskSetting);
    const select = (await screen.findByRole("combobox")) as HTMLSelectElement;
    await waitFor(() => expect(screen.getByRole("option", { name: "Linear" })).toBeTruthy());
    expect(select.value).toBe("local");
    await userEvent.setup().selectOptions(select, "Linear");
    await waitFor(() => expect(saved?.addTo).toBe("Linear"));
  });
});
