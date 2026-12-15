// @vitest-environment jsdom
// One provider's page (Settings › Models › a provider) against a fake Rust side.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ProviderConfig, type Settings } from "../lib/backend";
import { installProviderBackend, type ProviderBackend } from "../test-support/providerBackend";
import ProviderPage from "./ProviderPage.svelte";

describe("provider page", () => {
  let be: ProviderBackend;
  let current: Settings;

  const OPENAI: ProviderConfig = {
    id: "p-1",
    label: "Work",
    preset: "openai",
    defaultModel: "gpt-4.1",
  };

  beforeEach(() => {
    location.hash = "#/settings/providers/x";
    be = installProviderBackend();
  });

  afterEach(() => {
    cleanup();
    clearMocks();
    vi.restoreAllMocks();
  });

  /** Render the page for a provider (or "new"), feeding new settings back in like Settings does. */
  function mount(providerId: string) {
    let rerender: (props: Record<string, unknown>) => Promise<void> = async () => {};
    const onChange = (next: Settings) => {
      current = next;
      void rerender({ settings: next, providerId, onChange });
    };
    current = be.settings;
    const view = render(ProviderPage, { settings: current, providerId, onChange });
    rerender = view.rerender;
    return view;
  }

  const LIST = "#/settings/providers";

  it("adds a provider, saves its key under the provider's id and returns to the list", async () => {
    const user = userEvent.setup();
    mount("new");
    await user.type(screen.getByLabelText("Name"), "Personal");
    await user.type(screen.getByLabelText(/^API key/), "sk-test-not-real");
    await user.type(screen.getByLabelText("Default model"), "gpt-4.1");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(location.hash).toBe(LIST));
    expect(current.providers).toEqual([
      { id: "p-2", label: "Personal", preset: "openai", defaultModel: "gpt-4.1" },
    ]);
    expect(be.keys.get("provider.p-2")).toBe("sk-test-not-real");
    // The key isn't kept in the page.
    expect(document.body.innerHTML).not.toContain("sk-test-not-real");
  });

  it("shows Rust's refusal and stays on the page", async () => {
    const user = userEvent.setup();
    mount("new");
    await user.selectOptions(screen.getByLabelText("Type"), "generic");
    // The browser's own required check is bypassed to reach Rust's.
    (screen.getByLabelText(/^Base URL/) as HTMLInputElement).required = false;
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "An OpenAI-compatible provider needs a base URL",
    );
    expect(screen.getByRole("form", { name: "New provider" })).toBeTruthy();
    expect(location.hash).not.toBe(LIST);
  });

  it("says so, and stays, when changing the address deleted the saved key", async () => {
    const user = userEvent.setup();
    be.settings.providers = [OPENAI];
    be.keys.set("provider.p-1", "sk-test-not-real");
    mount("p-1");
    await screen.findByRole("button", { name: "Delete the saved key" });
    await user.type(screen.getByLabelText(/^Base URL/), "https://proxy.example.com/v1");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/saved key was deleted/)).toBeTruthy();
    expect(be.keys.has("provider.p-1")).toBe(false);
    expect(location.hash).not.toBe(LIST);
    expect(screen.queryByRole("button", { name: "Delete the saved key" })).toBeNull();
  });

  it("keeps the key on a rename and can replace it", async () => {
    const user = userEvent.setup();
    be.settings.providers = [OPENAI];
    be.keys.set("provider.p-1", "old-test-key");
    mount("p-1");
    await screen.findByRole("button", { name: "Delete the saved key" });
    const name = screen.getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Renamed");
    await user.type(screen.getByLabelText(/^API key/), "new-test-key");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(location.hash).toBe(LIST));
    expect(current.providers[0]?.label).toBe("Renamed");
    expect(be.keys.get("provider.p-1")).toBe("new-test-key");
  });

  it("deletes the saved key", async () => {
    const user = userEvent.setup();
    be.settings.providers = [OPENAI];
    be.keys.set("provider.p-1", "old-test-key");
    mount("p-1");
    await user.click(await screen.findByRole("button", { name: "Delete the saved key" }));
    expect(be.keys.has("provider.p-1")).toBe(false);
  });

  it("goes back to the list on Cancel without saving", async () => {
    const user = userEvent.setup();
    be.settings.providers = [OPENAI];
    mount("p-1");
    await user.type(await screen.findByLabelText("Name"), " edited");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(location.hash).toBe(LIST);
    expect(be.calls.some((c) => c.cmd === "update_provider")).toBe(false);
  });

  it("says so when the provider doesn't exist", async () => {
    mount("p-404");
    expect(await screen.findByText(/no provider with that id/)).toBeTruthy();
  });

  it("fetches the model list through Rust and offers it in the model field", async () => {
    const user = userEvent.setup();
    be.settings.providers = [OPENAI];
    be.modelsReply = [
      { type: "head", status: 200, headers: [["content-type", "application/json"]] },
      { type: "chunk", data: JSON.stringify({ data: [{ id: "gpt-5" }, { id: "gpt-4.1" }] }) },
      { type: "end" },
    ];
    const { container } = mount("p-1");
    await user.click(await screen.findByRole("button", { name: "Fetch models" }));
    expect(await screen.findByText("2 models found; pick one in the model field.")).toBeTruthy();
    const options = [...container.querySelectorAll("datalist option")].map((o) =>
      o.getAttribute("value"),
    );
    expect(options).toEqual(["gpt-4.1", "gpt-5"]);
    const request = be.calls.find((c) => c.cmd === "provider_request")!;
    expect(request.args).toMatchObject({ providerId: "p-1", path: "models", method: "GET" });
  });

  it("shows a model file by its name, with the full path as the value", async () => {
    const user = userEvent.setup();
    const PATH = "/private/tmp/models/Ternary-Bonsai-2-9B-PQ2_0.gguf";
    be.settings.providers = [
      { id: "p-1", label: "llama.cpp", preset: "generic", baseUrl: "http://localhost:8080/v1" },
    ];
    be.modelsReply = [
      { type: "head", status: 200, headers: [["content-type", "application/json"]] },
      { type: "chunk", data: JSON.stringify({ data: [{ id: PATH }] }) },
      { type: "end" },
    ];
    mount("p-1");
    await user.click(await screen.findByRole("button", { name: "Fetch models" }));
    const select = (await screen.findByRole("combobox", {
      name: "Default model",
    })) as HTMLSelectElement;
    await user.selectOptions(select, PATH);
    expect(select.value).toBe(PATH);
    expect(select.selectedOptions[0]?.textContent).toBe("Ternary-Bonsai-2-9B-PQ2_0");
    expect(screen.queryByText(PATH)).toBeNull();
  });

  it("reports a failed model list", async () => {
    const user = userEvent.setup();
    be.settings.providers = [OPENAI];
    be.modelsReply = [
      { type: "head", status: 401, headers: [] },
      { type: "chunk", data: JSON.stringify({ error: { message: "Invalid API key" } }) },
      { type: "end" },
    ];
    mount("p-1");
    await user.click(await screen.findByRole("button", { name: "Fetch models" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Couldn't fetch models/);
  });

  it("adds Claude Code with no address or key, and says where it found it", async () => {
    const user = userEvent.setup();
    mount("new");
    await user.selectOptions(screen.getByLabelText("Type"), "claude-code");
    // It's a program on this Mac: nothing to type for an address or a key, and no tools to choose.
    expect(screen.queryByLabelText(/Base URL/)).toBeNull();
    expect(screen.queryByLabelText(/API key/)).toBeNull();
    expect(screen.queryByLabelText("Send tools")).toBeNull();
    expect(await screen.findByText(/Found Claude Code/)).toBeTruthy();
    expect(screen.getByText("/Users/me/.nvm/bin/claude")).toBeTruthy();
    expect(screen.getByText(/It can use your tools/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(current.providers).toHaveLength(1));
    expect(current.providers[0]).toMatchObject({ preset: "claude-code" });
    const add = be.calls.find((c) => c.cmd === "add_provider")!;
    expect((add.args.input as { baseUrl: unknown }).baseUrl).toBeNull();
    expect(be.calls.some((c) => c.cmd === "set_api_key")).toBe(false);
  });

  it("points an Anthropic key at the Console and at Claude Code for the plan's own limits", async () => {
    const user = userEvent.setup();
    mount("new");
    await user.selectOptions(screen.getByLabelText("Type"), "anthropic");
    expect(screen.getByText(/console\.anthropic\.com/)).toBeTruthy();
    expect(screen.getByText(/monthly API\s+credits/)).toBeTruthy();
  });

  describe("tools", () => {
    it("saves the choice, and leaves it automatic by default", async () => {
      const user = userEvent.setup();
      mount("new");
      expect((screen.getByLabelText("Send tools") as HTMLSelectElement).value).toBe("auto");
      await user.selectOptions(screen.getByLabelText("Type"), "generic");
      await user.type(screen.getByLabelText(/^Base URL/), "http://localhost:8080/v1");
      await user.selectOptions(screen.getByLabelText("Send tools"), "off");
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(current.providers).toHaveLength(1));
      expect(current.providers[0]).toMatchObject({ preset: "generic", useTools: false });
    });

    it("loads a saved choice into the form", async () => {
      be.settings.providers = [
        {
          id: "p-1",
          label: "Picked",
          preset: "openai",
          useTools: true,
          allowedTools: ["read_note"],
        },
      ];
      mount("p-1");
      const select = (await screen.findByLabelText("Send tools")) as HTMLSelectElement;
      expect(select.value).toBe("selected");
      expect(await screen.findByText(/1 of 3 selected/)).toBeTruthy();
    });

    it("picks which tools to send, grouped by app, and saves the names", async () => {
      const user = userEvent.setup();
      mount("new");
      await user.selectOptions(screen.getByLabelText("Type"), "generic");
      await user.type(screen.getByLabelText(/^Base URL/), "http://localhost:8080/v1");
      await user.selectOptions(screen.getByLabelText("Send tools"), "selected");
      expect(await screen.findByText("Task App")).toBeTruthy();
      expect(screen.getByText("Built in")).toBeTruthy();
      expect(screen.getByText(/0 of 3 selected/)).toBeTruthy();
      await user.click(screen.getByLabelText("read_note"));
      await user.click(screen.getByLabelText("list_tasks"));
      expect(screen.getByText(/2 of 3 selected/)).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(current.providers).toHaveLength(1));
      expect(current.providers[0]).toMatchObject({
        useTools: true,
        allowedTools: ["read_note", "mcp__Task_App__list_tasks"],
      });
    });

    it("selects or clears a whole app at once", async () => {
      const user = userEvent.setup();
      mount("new");
      await user.selectOptions(screen.getByLabelText("Send tools"), "selected");
      await screen.findByText("Task App");
      await user.click(screen.getAllByRole("button", { name: "All" })[1]!);
      expect(screen.getByText(/2 of 3 selected/)).toBeTruthy();
      await user.click(screen.getAllByRole("button", { name: "None" })[1]!);
      expect(screen.getByText(/0 of 3 selected/)).toBeTruthy();
    });

    it("saves the load-as-needed choice, and drops it when tools are off", async () => {
      const user = userEvent.setup();
      mount("new");
      await user.selectOptions(screen.getByLabelText("Type"), "generic");
      await user.type(screen.getByLabelText(/^Base URL/), "http://localhost:8080/v1");
      await user.click(screen.getByLabelText("Load tools as needed"));
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(current.providers).toHaveLength(1));
      expect(current.providers[0]).toMatchObject({ lazyTools: true });
    });

    it("hides the load-as-needed choice while tools are off", async () => {
      const user = userEvent.setup();
      mount("new");
      expect(screen.getByLabelText("Load tools as needed")).toBeTruthy();
      await user.selectOptions(screen.getByLabelText("Send tools"), "off");
      expect(screen.queryByLabelText("Load tools as needed")).toBeNull();
    });

    it("narrows the list with the search box", async () => {
      const user = userEvent.setup();
      mount("new");
      await user.selectOptions(screen.getByLabelText("Send tools"), "selected");
      await screen.findByText("Task App");
      await user.type(screen.getByLabelText("Search tools"), "list");
      expect(screen.getByLabelText("list_tasks")).toBeTruthy();
      expect(screen.queryByLabelText("read_note")).toBeNull();
      expect(screen.queryByText("Built in")).toBeNull();
      await user.clear(screen.getByLabelText("Search tools"));
      await user.type(screen.getByLabelText("Search tools"), "zzz");
      expect(screen.getByText(/No tool matches/)).toBeTruthy();
    });
  });
});
