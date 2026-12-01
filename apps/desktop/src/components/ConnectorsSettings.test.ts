// @vitest-environment jsdom
// Settings › Connectors: the Connectors and Widgets tabs, and getting from a widget's missing
// connector to finding it in Discover.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ConnectorsSettings from "./ConnectorsSettings.svelte";

describe("Settings › Connectors tabs", () => {
  beforeEach(() => {
    mockIPC((cmd) => {
      if (cmd === "list_mcp_servers") return [];
      if (cmd === "list_widgets") {
        return {
          widgets: [
            {
              id: "calendar",
              name: "Calendar",
              version: "1",
              entry: "index.html",
              tools: [
                {
                  connection: "Google Calendar",
                  tool: "list_events",
                  granted: true,
                  available: false,
                  promptHidden: true,
                },
              ],
            },
          ],
          problems: [],
        };
      }
      return null;
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("takes you from a widget's missing connector to finding it in Discover", async () => {
    const user = userEvent.setup();
    render(ConnectorsSettings);
    await user.click(screen.getByRole("tab", { name: "Widgets" }));
    // Even with its prompt hidden, Connect… is there to find the connector.
    await user.click(await screen.findByRole("button", { name: "Connect…" }));
    // Back on Connectors, in Discover, with the connector searched for.
    await waitFor(() => expect(screen.getByRole("tab", { name: "Discover" })).toBeTruthy());
    const discover = screen.getByRole("tab", { name: "Discover" });
    await waitFor(() => expect(discover.getAttribute("aria-selected")).toBe("true"));
    expect((screen.getByLabelText("Search connectors") as HTMLInputElement).value).toBe(
      "Google Calendar",
    );
    // Google Calendar is listed, other services are not.
    expect(await screen.findByText("Google Calendar", { selector: "strong" })).toBeTruthy();
    expect(screen.queryByText("Notion", { selector: "strong" })).toBeNull();
  });

  it("opens on the usual list when you go to Connectors yourself", async () => {
    const user = userEvent.setup();
    render(ConnectorsSettings);
    await user.click(screen.getByRole("tab", { name: "Widgets" }));
    await user.click(screen.getByRole("tab", { name: "Connectors" }));
    expect(screen.getByRole("tab", { name: "Yours" }).getAttribute("aria-selected")).toBe("true");
    expect((screen.getByLabelText("Search connectors") as HTMLInputElement).value).toBe("");
  });
});
