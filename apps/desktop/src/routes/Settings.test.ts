// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  NO_EXPERIMENTS,
  resetMemoryBackend,
  type Settings,
} from "../lib/backend";
import { EXPERIMENTS } from "../lib/experiments";
import SettingsPage from "./Settings.svelte";

describe("settings page with the Rust backend (mocked IPC)", () => {
  let saved: Settings[] = [];
  let more: Partial<Settings> = {};
  let status: { backend: string; warning: string | null } = { backend: "keychain", warning: null };
  let connectors: unknown[] = [];
  let widgets: unknown[] = [];
  let program: string | null = null;
  let agentFileText: string | null = null;
  let listFails = false;

  beforeEach(() => {
    listFails = false;
    saved = [];
    more = {};
    connectors = [];
    widgets = [];
    program = null;
    agentFileText = null;
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    mockIPC(
      (cmd, args) => {
        if (cmd === "get_settings")
          return {
            settings: { ...DEFAULT_SETTINGS, theme: "light", ...more },
            warnings: ['Ignored an invalid value for "theme"'],
          };
        if (cmd === "save_settings") {
          const s = (args as { settings: Settings }).settings;
          saved.push(s);
          return s;
        }
        if (cmd === "secret_storage_status") return status;
        if (cmd === "browser_program_path") return program;
        if (cmd === "list_mcp_servers") return connectors;
        if (cmd === "add_mcp_server") {
          const input = (args as { input: { name: string; url: string } }).input;
          connectors = [
            ...connectors,
            {
              id: "new-1",
              name: input.name,
              command: "",
              args: [],
              envNames: [],
              url: input.url,
              enabled: true,
              status: { id: "new-1", name: input.name, state: "connected", tools: [] },
            },
          ];
          return connectors;
        }
        if (cmd === "read_reference_file") {
          if (agentFileText === null) throw "No such file";
          return { text: agentFileText, truncated: false };
        }
        if (cmd === "list_widgets") return { widgets, problems: [] };
        if (cmd === "provider_request") {
          if (listFails) throw new Error("Couldn't connect: llama.cpp server");
          const channel = (args as { onEvent: { onmessage: (e: unknown) => void } }).onEvent;
          const body = JSON.stringify({ data: [{ id: "qwen3:8b" }, { id: "llama3" }] });
          const events = [
            { type: "head", status: 200, headers: [["content-type", "application/json"]] },
            { type: "chunk", data: body },
            { type: "end" },
          ];
          setTimeout(() => events.forEach((e) => channel.onmessage(e)), 0);
          return null;
        }
        throw new Error(`unexpected command ${cmd}`);
      },
      { shouldMockEvents: true },
    );
  });

  afterEach(() => {
    cleanup();
    clearMocks();
    resetMemoryBackend();
  });

  it("loads settings from the backend and shows load warnings", async () => {
    render(SettingsPage);
    expect(await screen.findByText('Ignored an invalid value for "theme"')).toBeTruthy();
    expect(
      ((await screen.findByRole("combobox", { name: "Theme" })) as HTMLSelectElement).value,
    ).toBe("light");
  });

  it("saves the theme to the settings file", async () => {
    const user = userEvent.setup();
    render(SettingsPage);
    await screen.findByText('Ignored an invalid value for "theme"');
    await user.selectOptions(screen.getByRole("combobox", { name: "Theme" }), "dark");
    expect(saved.at(-1)).toMatchObject({ theme: "dark", defaultPermissionMode: "manual" });
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("turns math and diagrams on separately, both off by default", async () => {
    const user = userEvent.setup();
    render(SettingsPage);
    await screen.findByText('Ignored an invalid value for "theme"');
    const math = screen.getByRole("checkbox", { name: /Show math/ }) as HTMLInputElement;
    const diagrams = screen.getByRole("checkbox", { name: /Mermaid diagrams/ }) as HTMLInputElement;
    expect([math.checked, diagrams.checked]).toEqual([false, false]);
    await user.click(math);
    expect(saved.at(-1)?.rendering).toEqual({ math: true, diagrams: false });
    await user.click(diagrams);
    expect(saved.at(-1)?.rendering).toEqual({ math: true, diagrams: true });
  });

  it("shows the menu bar icon by default, and turning it off is saved", async () => {
    const user = userEvent.setup();
    render(SettingsPage);
    await screen.findByText('Ignored an invalid value for "theme"');
    const icon = screen.getByRole("checkbox", { name: /Menu bar icon/ }) as HTMLInputElement;
    expect(icon.checked).toBe(true);
    await user.click(icon);
    expect(saved.at(-1)?.menuBarIcon).toBe(false);
    await user.click(icon);
    expect(saved.at(-1)?.menuBarIcon).toBe(true);
  });

  it("keeps the experimental suggestion card off until it is turned on", async () => {
    const user = userEvent.setup();
    render(SettingsPage);
    await screen.findByText('Ignored an invalid value for "theme"');
    const card = screen.getByRole("checkbox", { name: /Suggest a task in Everything/ });
    expect((card as HTMLInputElement).checked).toBe(false);
    await user.click(card);
    expect(saved.at(-1)?.experimental).toEqual({ ...NO_EXPERIMENTS, suggestionCard: true });
  });

  it("has a switch for every experiment, each off, and saves only the one turned on", async () => {
    const user = userEvent.setup();
    render(SettingsPage);
    await screen.findByText('Ignored an invalid value for "theme"');
    for (const item of EXPERIMENTS) {
      const box = screen.getByRole("checkbox", { name: new RegExp(item.title.slice(0, 12)) });
      expect((box as HTMLInputElement).checked, item.title).toBe(false);
    }
    await user.click(screen.getByRole("checkbox", { name: /Scheduled tasks/ }));
    expect(saved.at(-1)?.experimental).toEqual({ ...NO_EXPERIMENTS, schedules: true });
    await user.click(screen.getByRole("checkbox", { name: /Scheduled tasks/ }));
    expect(saved.at(-1)?.experimental).toEqual(NO_EXPERIMENTS);
    await user.click(screen.getByRole("checkbox", { name: /Channels/ }));
    expect(saved.at(-1)?.experimental).toEqual({ ...NO_EXPERIMENTS, channels: true });
  });

  it("saves the default system prompt, and clearing it removes it", async () => {
    const user = userEvent.setup();
    render(SettingsPage);
    await screen.findByText('Ignored an invalid value for "theme"');
    const field = screen.getByLabelText("Default system prompt");
    await user.type(field, "Answer briefly.");
    await user.tab();
    expect(saved.at(-1)?.defaultSystemPrompt).toBe("Answer briefly.");
    await user.clear(field);
    await user.tab();
    expect(saved.at(-1)?.defaultSystemPrompt).toBeNull();
  });

  it("turns secret categories on and off, all on by default", async () => {
    const user = userEvent.setup();
    render(SettingsPage);
    await screen.findByText('Ignored an invalid value for "theme"');
    const cards = screen.getByRole("checkbox", {
      name: "Payment card numbers",
    }) as HTMLInputElement;
    expect(cards.checked).toBe(true);
    expect(
      screen
        .getAllByRole("checkbox", { name: /keys|tokens|card/i })
        .every((c) => (c as HTMLInputElement).checked),
    ).toBe(true);
    await user.click(cards);
    expect(saved.at(-1)?.redaction).toEqual({
      apiKeys: true,
      tokens: true,
      jwt: true,
      privateKeys: true,
      cardNumbers: false,
    });
  });

  it("shows the optional features as tiles that open a page each, away from Permissions", async () => {
    const user = userEvent.setup();
    render(SettingsPage, { section: "integrations" });
    for (const name of ["Obsidian", "Web search", "Browser", "Shell commands"]) {
      expect(await screen.findByRole("link", { name: new RegExp(name) })).toBeTruthy();
    }
    // Nothing is on yet, so there is no Enabled row, and the search narrows the tiles.
    expect(screen.queryByText("Enabled", { selector: "h2" })).toBeNull();
    await user.type(screen.getByRole("searchbox", { name: "Search integrations" }), "obs");
    expect(screen.queryByRole("link", { name: /Web search/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Obsidian/ }).getAttribute("href")).toBe(
      "#/settings/integrations/obsidian",
    );
    cleanup();
    // The old "plugins" link opens the same page.
    render(SettingsPage, { section: "plugins" });
    expect(await screen.findByRole("heading", { name: "Integrations" })).toBeTruthy();
    cleanup();
    render(SettingsPage, { section: "permissions" });
    await screen.findByRole("heading", { name: "Starting mode" });
    expect(screen.queryByRole("heading", { name: "Web search" })).toBeNull();
    // One link in the page's text, besides the one in the navigation.
    const links = screen.getAllByRole("link", { name: "Integrations" });
    expect(links).toHaveLength(2);
    expect(links.every((l) => l.getAttribute("href") === "#/settings/integrations")).toBe(true);
  });

  it("shows an integration's page with what it does, and lists it as enabled once it is on", async () => {
    render(SettingsPage, { section: "integrations", item: "web-search" });
    expect(await screen.findByRole("heading", { name: "Web search" })).toBeTruthy();
    expect(screen.getByText(/search the web through a SearXNG/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /‹ Integrations/ }).getAttribute("href")).toBe(
      "#/settings/integrations",
    );
    cleanup();
    more = { tools: { ...DEFAULT_SETTINGS.tools, webSearch: true } };
    render(SettingsPage, { section: "integrations" });
    expect(await screen.findByText("Enabled", { selector: "h2" })).toBeTruthy();
  });

  it("lists Task App and Penpot as integrations, and Penpot's page has the Connect card and its steps", async () => {
    render(SettingsPage, { section: "integrations" });
    expect(await screen.findByRole("link", { name: /Task App/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Penpot/ }).getAttribute("href")).toBe(
      "#/settings/integrations/penpot",
    );
    cleanup();
    render(SettingsPage, { section: "integrations", item: "penpot" });
    expect(await screen.findByRole("heading", { name: "Penpot" })).toBeTruthy();
    expect(screen.getByText(/choose MCP › Connect in its toolbar/)).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Connect" })).toBeTruthy();
  });

  it("says so when an integration's address is wrong", async () => {
    render(SettingsPage, { section: "integrations", item: "nope" });
    expect(await screen.findByText(/There is no integration called/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Integrations" })).toBeTruthy();
  });

  it("lets you choose the built-in browser, and says what it is", async () => {
    const user = userEvent.setup();
    render(SettingsPage, { section: "integrations", item: "browser" });
    const ladybird = (await screen.findByRole("radio", {
      name: "Ladybird, hidden",
    })) as HTMLInputElement;
    expect(ladybird.checked).toBe(true);
    await user.click(screen.getByRole("radio", { name: /Built-in browser/ }));
    await waitFor(() => expect(saved.at(-1)?.tools.browserEngine).toBe("builtin"));
    expect(await screen.findByText(/this computer's web view/)).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Ask sites for their phone layouts" }));
    await waitFor(() => expect(saved.at(-1)?.tools.browserMobile).toBe(true));
    expect(screen.queryByRole("button", { name: /Choose WebDriver program/ })).toBeNull();
  });

  it("searches settings from the sidebar and links to the page", async () => {
    const user = userEvent.setup();
    render(SettingsPage, { section: "general" });
    await user.type(await screen.findByRole("searchbox", { name: "Search settings" }), "shell");
    const results = screen.getByRole("list", { name: "Search results" });
    expect(
      within(results)
        .getByRole("link", { name: /Shell commands/ })
        .getAttribute("href"),
    ).toBe("#/settings/integrations/shell");
    await user.clear(screen.getByRole("searchbox", { name: "Search settings" }));
    await user.type(screen.getByRole("searchbox", { name: "Search settings" }), "zzzz");
    expect(screen.getByText(/Nothing matches/)).toBeTruthy();
  });

  it("resets the General options to their defaults, after asking", async () => {
    const user = userEvent.setup();
    render(SettingsPage, { section: "general" });
    const math = (await screen.findByRole("checkbox", { name: /Show math/ })) as HTMLInputElement;
    await waitFor(() => expect(math.disabled).toBe(false));
    await user.click(math);
    await waitFor(() => expect(saved.at(-1)?.rendering.math).toBe(true));
    await user.click(screen.getByRole("button", { name: /Reset General to defaults/ }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Reset to defaults" }),
    );
    await waitFor(() => expect(saved.at(-1)?.rendering.math).toBe(false));
  });

  it("keeps shell commands off until turned on", async () => {
    const user = userEvent.setup();
    render(SettingsPage, { section: "integrations", item: "shell" });
    const box = (await screen.findByRole("checkbox", {
      name: "Let the assistant run shell commands",
    })) as HTMLInputElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    expect(box.checked).toBe(false);
    await user.click(box);
    // It asks first, and stays off if you decline.
    const dialog = await screen.findByRole("dialog");
    expect(box.checked).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "Leave off" }));
    expect(saved.length).toBe(0);
    await user.click(box);
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Turn on shell commands",
      }),
    );
    await waitFor(() => expect(saved.at(-1)?.tools).toMatchObject({ shell: true }));
  });

  it("keeps web search off until turned on, and saves the SearXNG address", async () => {
    const user = userEvent.setup();
    render(SettingsPage, { section: "integrations", item: "web-search" });
    const box = (await screen.findByRole("checkbox", {
      name: "Let the assistant search the web",
    })) as HTMLInputElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    expect(box.checked).toBe(false);
    const url = screen.getByLabelText("SearXNG URL") as HTMLInputElement;
    expect(url.value).toBe("http://127.0.0.1:8080");
    await user.click(box);
    expect(saved.at(-1)?.tools).toMatchObject({ webSearch: true, shell: false });
    await user.clear(url);
    await user.type(url, " http://127.0.0.1:9090 ");
    url.blur();
    await waitFor(() => expect(saved.at(-1)?.tools.searxngUrl).toBe("http://127.0.0.1:9090"));
  });

  it("keeps the browser off until turned on and says which program it would use", async () => {
    program = "/Applications/Ladybird.app/Contents/MacOS/WebDriver";
    const user = userEvent.setup();
    render(SettingsPage, { section: "integrations", item: "browser" });
    const box = (await screen.findByRole("checkbox", {
      name: "Let the assistant browse the web",
    })) as HTMLInputElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    expect(box.checked).toBe(false);
    expect(await screen.findByText((text) => text.includes(program ?? ""))).toBeTruthy();
    await user.click(box);
    expect(saved.at(-1)?.tools).toMatchObject({ browser: true, webSearch: false });
  });

  it("says when Ladybird's WebDriver program wasn't found", async () => {
    render(SettingsPage, { section: "integrations", item: "browser" });
    expect(await screen.findByText(/WebDriver program wasn't found/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose WebDriver program…" })).toBeTruthy();
  });

  it("picks Auto's reviewer model, or none", async () => {
    more = {
      providers: [
        { id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" },
        { id: "p-2", label: "Local", preset: "ollama" },
      ],
    };
    const user = userEvent.setup();
    render(SettingsPage, { section: "permissions" });
    const select = (await screen.findByRole("combobox", { name: "Provider" })) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    expect(select.value).toBe("");
    expect(screen.queryByLabelText("Reviewer model")).toBeNull();
    // The provider's default model is used until another is typed.
    await user.selectOptions(select, "p-1");
    await waitFor(() =>
      expect(saved.at(-1)?.reviewer).toEqual({ providerId: "p-1", model: "gpt-4.1" }),
    );
    const model = (await screen.findByLabelText("Reviewer model")) as HTMLInputElement;
    expect(model.value).toBe("gpt-4.1");
    await user.clear(model);
    await user.type(model, " mini-1 ");
    model.blur();
    await waitFor(() =>
      expect(saved.at(-1)?.reviewer).toEqual({ providerId: "p-1", model: "mini-1" }),
    );
    await user.selectOptions(select, "");
    await waitFor(() => expect(saved.at(-1)?.reviewer).toBeNull());
    expect(screen.queryByLabelText("Reviewer model")).toBeNull();
  });

  it("offers the reviewer's models as a dropdown once its provider lists them", async () => {
    more = {
      providers: [{ id: "p-2", label: "Local", preset: "ollama" }],
      reviewer: { providerId: "p-2", model: "" },
    };
    const user = userEvent.setup();
    render(SettingsPage, { section: "permissions" });
    const model = (await screen.findByRole("combobox", {
      name: "Reviewer model",
    })) as HTMLSelectElement;
    expect([...model.options].map((o) => o.value)).toEqual(["llama3", "qwen3:8b"]);
    await user.selectOptions(model, "qwen3:8b");
    await waitFor(() =>
      expect(saved.at(-1)?.reviewer).toEqual({ providerId: "p-2", model: "qwen3:8b" }),
    );
  });

  it("flags Models, not the page banner, when the reviewer's server can't be reached", async () => {
    listFails = true;
    more = {
      providers: [{ id: "p-2", label: "Local", preset: "ollama" }],
      reviewer: { providerId: "p-2", model: "llama3" },
    };
    const user = userEvent.setup();
    render(SettingsPage, { section: "general" });
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    await within(nav).findByRole("img", { name: "1 needs attention" });
    expect(screen.queryByRole("alert")).toBeNull();
    listFails = false;
    await user.click(within(nav).getByRole("link", { name: /Models/ }));
  });

  it("explains the failure on the Models page, with a way to retry", async () => {
    listFails = true;
    more = {
      providers: [{ id: "p-2", label: "Local", preset: "ollama" }],
      reviewer: { providerId: "p-2", model: "llama3" },
    };
    const user = userEvent.setup();
    render(SettingsPage, { section: "providers" });
    await screen.findByText(/reviewer can't reach Local/);
    listFails = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText(/reviewer can't reach Local/)).toBeNull());
  });

  it("takes the first listed model when the reviewer has none", async () => {
    more = {
      providers: [{ id: "p-2", label: "Local", preset: "ollama" }],
      reviewer: { providerId: "p-2", model: "" },
    };
    render(SettingsPage, { section: "permissions" });
    await waitFor(() =>
      expect(saved.at(-1)?.reviewer).toEqual({ providerId: "p-2", model: "llama3" }),
    );
  });

  it("says where keys are stored, and warns about the file fallback", async () => {
    render(SettingsPage, { section: "providers" });
    expect(await screen.findByText(/stored in macOS Keychain/)).toBeTruthy();
    cleanup();
    status = {
      backend: "file",
      warning:
        "No system keychain is available. API keys are stored in /x/secrets.json, readable only by your user account.",
    };
    render(SettingsPage, { section: "providers" });
    expect(await screen.findByText(/readable only by your user account/)).toBeTruthy();
    expect(screen.getByText(/stored in a private file/)).toBeTruthy();
  });

  describe("agent folder", () => {
    const VAULT = {
      id: "lib-v",
      label: "Agent Vault",
      path: "/Users/x/Agent Vault",
      role: "vault",
    };

    it("is none until chosen, and choosing a library saves it", async () => {
      more = { libraries: [VAULT as never] };
      const user = userEvent.setup();
      render(SettingsPage, { section: "libraries" });
      const select = (await screen.findByRole("combobox", {
        name: "Agent folder",
      })) as HTMLSelectElement;
      await screen.findByRole("option", { name: "Agent Vault" });
      expect(select.value).toBe("");
      await user.selectOptions(select, "lib-v");
      await waitFor(() => expect(saved.at(-1)?.agentLibrary).toBe("lib-v"));
    });

    it("says whether the folder has its AGENTS.md", async () => {
      more = { libraries: [VAULT as never], agentLibrary: "lib-v" };
      agentFileText = "Be brief.";
      render(SettingsPage, { section: "libraries" });
      expect(await screen.findByText(/AGENTS\.md found/)).toBeTruthy();
      cleanup();
      agentFileText = null;
      render(SettingsPage, { section: "libraries" });
      expect(await screen.findByText(/No AGENTS\.md yet/)).toBeTruthy();
    });

    it("saves the reports folder, and the default is not stored", async () => {
      more = { libraries: [VAULT as never], agentLibrary: "lib-v" };
      const user = userEvent.setup();
      render(SettingsPage, { section: "libraries" });
      const box = (await screen.findByRole("textbox", {
        name: "Reports folder",
      })) as HTMLInputElement;
      await waitFor(() => expect(box.disabled).toBe(false));
      expect(box.value).toBe("Reports");
      await user.clear(box);
      await user.type(box, "Research/Agent");
      await user.tab();
      await waitFor(() => expect(saved.at(-1)?.agentReportsFolder).toBe("Research/Agent"));
      await user.clear(box);
      await user.type(box, "Reports");
      await user.tab();
      await waitFor(() => expect("agentReportsFolder" in saved.at(-1)!).toBe(false));
    });

    it("clears the choice with None", async () => {
      more = { libraries: [VAULT as never], agentLibrary: "lib-v" };
      const user = userEvent.setup();
      render(SettingsPage, { section: "libraries" });
      const select = (await screen.findByRole("combobox", {
        name: "Agent folder",
      })) as HTMLSelectElement;
      await waitFor(() => expect(select.value).toBe("lib-v"));
      await user.selectOptions(select, "");
      await waitFor(() => expect(saved.at(-1)).toBeDefined());
      expect("agentLibrary" in saved.at(-1)!).toBe(false);
    });
  });

  it("opens one provider on its own page, with a way back to the list", async () => {
    more = { providers: [{ id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" }] };
    render(SettingsPage, { section: "providers", item: "p-1" });
    const back = await screen.findByRole("link", { name: "‹ Models" });
    expect(back.getAttribute("href")).toBe("#/settings/providers");
    expect(await screen.findByRole("heading", { name: "Work" })).toBeTruthy();
    expect(screen.getByRole("form", { name: "Edit provider" })).toBeTruthy();
    // The list's own heading isn't on a provider's page.
    expect(screen.queryByRole("heading", { name: "Models" })).toBeNull();
  });

  describe("the menu, Integrations and Widgets", () => {
    const broken = (id: string) => ({
      id,
      name: `Linear (${id})`,
      command: "",
      args: [],
      envNames: [],
      url: "https://mcp.linear.app/mcp",
      enabled: true,
      status: { id, name: id, state: "failed", needsAuth: true, tools: [] },
    });

    it("has Models, Integrations and Widgets, and no Connectors tab", async () => {
      render(SettingsPage);
      const nav = await screen.findByRole("navigation", { name: "Settings sections" });
      const links = Array.from(nav.querySelectorAll("li a")).map((a) => a.textContent?.trim());
      expect(links).toContain("Models");
      expect(links.some((l) => l?.startsWith("Integrations"))).toBe(true);
      expect(links).toContain("Widgets");
      expect(links.some((l) => l?.startsWith("Connectors"))).toBe(false);
      expect(links).not.toContain("Providers");
      expect(links.some((l) => l?.includes("MCP"))).toBe(false);
    });

    it.each(["connectors", "mcp", "plugins"])(
      "opens Integrations from the old %s link",
      async (old) => {
        render(SettingsPage, { section: old });
        expect(await screen.findByRole("searchbox", { name: "Search integrations" })).toBeTruthy();
        expect(screen.queryByRole("heading", { name: "Connectors" })).toBeNull();
      },
    );

    it("opens Widgets on its own page", async () => {
      render(SettingsPage, { section: "widgets" });
      expect(await screen.findByRole("heading", { name: "Widgets" })).toBeTruthy();
      expect(await screen.findByText(/No widgets installed/)).toBeTruthy();
    });

    it("lists what needs you first on Integrations, with your own connectors and the Add tile", async () => {
      connectors = [
        broken("a"),
        {
          ...broken("b"),
          name: "Mine",
          url: "https://mine.example.com/mcp",
          status: { id: "b", name: "Mine", state: "connected", tools: [] },
        },
      ];
      render(SettingsPage, { section: "integrations" });
      const first = await screen.findByRole("heading", { name: "Needs attention" });
      // The Linear tile under it says so; the other tiles are not in that row.
      const row = first.closest("section") as HTMLElement;
      expect(row.textContent).toContain("Linear");
      expect(row.textContent).toContain("Needs attention");
      expect(row.textContent).not.toContain("Mine");
      // A connector of your own has a tile that opens its page, and Add custom connector is last.
      await screen.findByRole("heading", { name: "All integrations" });
      const mine = screen.getAllByRole("link", { name: /Mine/ });
      expect(mine.every((l) => l.getAttribute("href") === "#/settings/integrations/custom-b")).toBe(
        true,
      );
      const links = screen.getAllByRole("link", { name: /.+/ });
      const add = screen.getByRole("link", { name: /Add custom connector/ });
      expect(add.getAttribute("href")).toBe("#/settings/integrations/custom-new");
      expect(links.indexOf(add)).toBeGreaterThan(links.indexOf(mine.at(-1)!));
    });

    it("opens a connector of your own on its own page, with its tools and menu", async () => {
      connectors = [
        {
          ...broken("b"),
          name: "Mine",
          url: "https://mine.example.com/mcp",
          status: { id: "b", name: "Mine", state: "connected", tools: [] },
        },
      ];
      render(SettingsPage, { section: "integrations", item: "custom-b" });
      expect(await screen.findByRole("heading", { name: "Mine" })).toBeTruthy();
      expect(await screen.findByRole("button", { name: "Actions for Mine" })).toBeTruthy();
      expect(screen.queryByText(/There is no integration called/)).toBeNull();
    });

    it("follows a connector you add to the service it turns out to be", async () => {
      location.hash = "";
      const user = userEvent.setup();
      render(SettingsPage, { section: "integrations", item: "custom-new" });
      await user.click(await screen.findByRole("button", { name: "+ Add ▾" }));
      await user.click(screen.getByRole("menuitem", { name: "Custom connector (URL)" }));
      await user.type(screen.getByLabelText("Name"), "Work tracker");
      await user.type(screen.getByLabelText("URL"), "https://mcp.linear.app/mcp");
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(location.hash).toBe("#/settings/integrations/linear"));
    });

    it("says a connector of your own is gone only once the list is read", async () => {
      render(SettingsPage, { section: "integrations", item: "custom-b" });
      expect(await screen.findByText(/There is no integration called/)).toBeTruthy();
    });

    it("sends a widget's Connect… to the page of the connector it needs", async () => {
      const connectorWidget = {
        id: "w",
        name: "Projects",
        entry: "index.html",
        tools: [
          { connection: "Linear (a)", tool: "list_projects", granted: false, available: false },
        ],
      };
      widgets = [connectorWidget];
      connectors = [broken("a")];
      location.hash = "";
      render(SettingsPage, { section: "widgets" });
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Connect…" }));
      expect(location.hash).toBe("#/settings/integrations/linear");
    });

    it("shows how many connectors need you beside Integrations", async () => {
      connectors = [broken("a"), broken("b")];
      render(SettingsPage);
      expect(await screen.findByRole("img", { name: "2 need attention" })).toBeTruthy();
    });

    it("shows no count when all is well", async () => {
      render(SettingsPage);
      await screen.findByRole("navigation", { name: "Settings sections" });
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByRole("img", { name: /need attention/ })).toBeNull();
    });
  });
});
