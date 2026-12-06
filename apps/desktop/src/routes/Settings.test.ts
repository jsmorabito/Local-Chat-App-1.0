// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, resetMemoryBackend, type Settings } from "../lib/backend";
import SettingsPage from "./Settings.svelte";

describe("settings page with the Rust backend (mocked IPC)", () => {
  let saved: Settings[] = [];
  let more: Partial<Settings> = {};
  let status: { backend: string; warning: string | null } = { backend: "keychain", warning: null };
  let connectors: unknown[] = [];
  let program: string | null = null;

  beforeEach(() => {
    saved = [];
    more = {};
    connectors = [];
    program = null;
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
        if (cmd === "list_widgets") return { widgets: [], problems: [] };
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
      ((await screen.findByRole("radio", { name: "Light" })) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("saves the theme to the settings file", async () => {
    const user = userEvent.setup();
    render(SettingsPage);
    await screen.findByText('Ignored an invalid value for "theme"');
    await user.click(screen.getByRole("radio", { name: "Dark" }));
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
    await screen.findByText("Starting mode", { selector: "legend" });
    expect(screen.queryByText("Web search", { selector: "legend" })).toBeNull();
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
    expect(await screen.findByText(/web view \(WebKit on a Mac\)/)).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Ask sites for their phone layouts" }));
    await waitFor(() => expect(saved.at(-1)?.tools.browserMobile).toBe(true));
    expect(screen.queryByRole("button", { name: /Choose WebDriver program/ })).toBeNull();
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
    expect(saved.at(-1)?.tools).toMatchObject({ shell: true });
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
    expect(await screen.findByText(program)).toBeTruthy();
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

  describe("the menu and the Connectors page", () => {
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

    it("calls them Models and Connectors", async () => {
      render(SettingsPage);
      const nav = await screen.findByRole("navigation", { name: "Settings sections" });
      const links = Array.from(nav.querySelectorAll("li a")).map((a) => a.textContent?.trim());
      expect(links).toContain("Models");
      expect(links.some((l) => l?.startsWith("Connectors"))).toBe(true);
      expect(links).not.toContain("Providers");
      expect(links.some((l) => l?.includes("MCP"))).toBe(false);
    });

    it("opens Connectors, with its Widgets tab, and still honours the old mcp link", async () => {
      render(SettingsPage, { section: "mcp" });
      expect(await screen.findByRole("heading", { name: "Connectors" })).toBeTruthy();
      expect(screen.getByRole("tab", { name: "Widgets" })).toBeTruthy();
    });

    it("shows how many connectors need you beside the menu item", async () => {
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
