// @vitest-environment jsdom
// Settings › Floating window › Side chat: whether side chats are kept, and where.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import SideChatSetting from "./SideChatSetting.svelte";

afterEach(async () => {
  cleanup();
  await new Promise((r) => setTimeout(r, 20));
  clearMocks();
});

describe("Side chat setting", () => {
  it("offers the other chats' folder, each chat folder and not keeping, and saves the choice", async () => {
    const saved: Record<string, unknown>[] = [];
    fakeFs(undefined, {
      extra: (cmd, args) => {
        if (cmd === "save_settings") {
          saved.push(args.settings as Record<string, unknown>);
          return args.settings;
        }
        return null;
      },
    });
    render(SideChatSetting);
    const select = (await screen.findByRole("combobox")) as HTMLSelectElement;
    await waitFor(() => expect(screen.getByRole("option", { name: "In App Chats" })).toBeTruthy());
    expect(select.value).toBe("");
    const user = userEvent.setup();
    await user.selectOptions(select, "off");
    await waitFor(() => expect(saved.at(-1)?.sideChatSave).toBe("off"));
    await user.selectOptions(select, "");
    await waitFor(() => expect(saved.at(-1)).not.toHaveProperty("sideChatSave"));
  });
});
