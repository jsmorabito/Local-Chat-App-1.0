// @vitest-environment jsdom
// The floating window's browser view: an address bar, and a page that steps aside for menus.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import BrowserPad from "./BrowserPad.svelte";

let asked: { cmd: string; args: Record<string, unknown> }[];
let page: string | null;
let refuse: string | null;
let searchError: string | null;
let tint: { hex: string; scrolled: boolean } | null;
let wide: boolean | null;

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  asked = [];
  page = null;
  refuse = null;
  searchError = null;
  tint = null;
  wide = null;
  localStorage.clear();
  fakeFs(undefined, {
    extra: (cmd, args) => {
      if (!cmd.startsWith("float_browser_")) return null;
      asked.push({ cmd, args });
      if (cmd === "float_browser_url") return page;
      if (cmd === "float_browser_tint") return tint;
      if (cmd === "float_browser_wide") return wide;
      if (cmd === "float_browser_agent") return args.phone ?? false;
      if (cmd === "float_browser_go" && refuse) throw refuse;
      if (cmd === "float_browser_search") {
        if (searchError) throw searchError;
        return `https://search.example/?q=${encodeURIComponent(String(args.query))}`;
      }
      return null;
    },
  });
});
afterEach(() => {
  cleanup();
  clearMocks();
  vi.unstubAllGlobals();
});

const sent = (cmd: string) => asked.filter((a) => a.cmd === cmd);

describe("the floating browser view", () => {
  it("opens the address you type, putting https in front of a bare name", async () => {
    const user = userEvent.setup();
    render(BrowserPad);
    await user.type(screen.getByRole("textbox", { name: "Address" }), "example.com/a{Enter}");
    await waitFor(() => expect(sent("float_browser_go")).toHaveLength(1));
    expect(sent("float_browser_go")[0]?.args).toEqual({ url: "https://example.com/a" });
  });

  it("searches for what you typed when it is not an address", async () => {
    const user = userEvent.setup();
    render(BrowserPad);
    await user.type(screen.getByRole("textbox", { name: "Address" }), "cute cats{Enter}");
    await waitFor(() => expect(sent("float_browser_go")).toHaveLength(1));
    expect(sent("float_browser_search")[0]?.args).toEqual({ query: "cute cats" });
    expect(sent("float_browser_go")[0]?.args).toEqual({
      url: "https://search.example/?q=cute%20cats",
    });
  });

  it("does not search for a place on your own computer or network", async () => {
    const user = userEvent.setup();
    render(BrowserPad);
    await user.type(screen.getByRole("textbox", { name: "Address" }), "localhost:3000{Enter}");
    expect((await screen.findByRole("alert")).textContent).toContain("your own network");
    expect(sent("float_browser_search")).toHaveLength(0);
    expect(sent("float_browser_go")).toHaveLength(0);
  });

  it("says why when the search can't be made, and opens nothing", async () => {
    searchError = "Set a search address in Settings first";
    const user = userEvent.setup();
    render(BrowserPad);
    await user.type(screen.getByRole("textbox", { name: "Address" }), "cats{Enter}");
    expect((await screen.findByRole("alert")).textContent).toContain("Set a search address");
    expect(sent("float_browser_go")).toHaveLength(0);
  });

  it("shows why a page can't be opened", async () => {
    refuse = "Pages on this computer or your own network can't be opened";
    const user = userEvent.setup();
    render(BrowserPad);
    await user.type(
      screen.getByRole("textbox", { name: "Address" }),
      "http://localhost:3000{Enter}",
    );
    expect((await screen.findByRole("alert")).textContent).toContain("your own network");
  });

  it("shows the page it kept while you were in another view", async () => {
    page = "https://example.com/kept";
    render(BrowserPad);
    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Address" }) as HTMLInputElement).value).toBe(
        "https://example.com/kept",
      ),
    );
    expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("keeps back, forward and reload off until a page is open", async () => {
    render(BrowserPad);
    for (const name of ["Back", "Forward", "Reload"]) {
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("shrinks the window's web view to the bar once a page is open, so the page gets the clicks", async () => {
    page = "https://example.com/";
    render(BrowserPad);
    await waitFor(() =>
      expect(sent("float_browser_layout").at(-1)?.args).toMatchObject({
        expanded: false,
        page: true,
      }),
    );
  });

  it("keeps the whole window for its own web view until a page is open", async () => {
    render(BrowserPad);
    await waitFor(() => expect(sent("float_browser_layout")).not.toHaveLength(0));
    expect(sent("float_browser_layout").at(-1)?.args).toMatchObject({
      expanded: true,
      page: false,
    });
  });

  it("gives the whole window back while a menu or panel is open", async () => {
    page = "https://example.com/";
    const view = render(BrowserPad);
    await waitFor(() =>
      expect(sent("float_browser_layout").at(-1)?.args).toMatchObject({ expanded: false }),
    );
    await view.rerender({ covered: true });
    await waitFor(() =>
      expect(sent("float_browser_layout").at(-1)?.args).toMatchObject({
        expanded: true,
        page: true,
      }),
    );
  });

  it("hands the window back when you leave the view", async () => {
    const view = render(BrowserPad);
    await waitFor(() => expect(sent("float_browser_layout")).not.toHaveLength(0));
    const before = sent("float_browser_hide").length;
    view.unmount();
    await waitFor(() => expect(sent("float_browser_hide").length).toBeGreaterThan(before));
  });

  describe("the bar's colour", () => {
    const top = () => document.querySelector(".top") as HTMLElement;

    it("is the page's colour, solid, with matching text, while the page is at its top", async () => {
      page = "https://discord.com/";
      tint = { hex: "1f1f6f", scrolled: false };
      render(BrowserPad);
      await waitFor(() => expect(top().classList.contains("tinted")).toBe(true));
      expect(top().style.getPropertyValue("--tint")).toBe("#1f1f6f");
      expect(top().classList.contains("scrolled")).toBe(false);
      expect(top().classList.contains("tone-dark")).toBe(true);
    });

    it("turns translucent once the page has scrolled", async () => {
      page = "https://discord.com/";
      tint = { hex: "5865f2", scrolled: true };
      render(BrowserPad);
      await waitFor(() => expect(top().classList.contains("scrolled")).toBe(true));
      expect(top().style.getPropertyValue("--tint")).toBe("#5865f2");
    });

    it("keeps the colour from the page's top while content scrolls under the bar", async () => {
      page = "https://duckduckgo.com/";
      tint = { hex: "1f1f6f", scrolled: false };
      render(BrowserPad);
      await waitFor(() => expect(top().style.getPropertyValue("--tint")).toBe("#1f1f6f"));
      // Scrolled: what the page answers now is an image under the bar, not its colour.
      tint = { hex: "f4c2c2", scrolled: true };
      await waitFor(() => expect(top().classList.contains("scrolled")).toBe(true));
      expect(top().style.getPropertyValue("--tint")).toBe("#1f1f6f");
    });

    it("has no colour until a page is open", async () => {
      tint = { hex: "1f1f6f", scrolled: false };
      render(BrowserPad);
      await waitFor(() => expect(sent("float_browser_url")).toHaveLength(1));
      expect(top().classList.contains("tinted")).toBe(false);
    });
  });
  it("shows a site as a phone from the phone button, and remembers it", async () => {
    const user = userEvent.setup();
    page = "https://duckduckgo.com/?q=x";
    render(BrowserPad);
    const button = await screen.findByRole("button", { name: "View as phone" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(sent("float_browser_nav")).toHaveLength(1));
    expect(sent("float_browser_agent").at(-1)?.args).toEqual({ phone: true });
    expect(sent("float_browser_nav")[0]?.args).toEqual({ action: "reload" });
    await screen.findByRole("button", { name: "View as desktop" });
    expect(localStorage.getItem("local-chat.browser-phone-sites")).toContain("duckduckgo.com");
  });

  it("opens a site the way you chose for it, before loading it", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "local-chat.browser-phone-sites",
      JSON.stringify({ "duckduckgo.com": true }),
    );
    render(BrowserPad);
    await user.type(screen.getByRole("textbox", { name: "Address" }), "duckduckgo.com{Enter}");
    await waitFor(() => expect(sent("float_browser_go")).toHaveLength(1));
    const order = asked.map((a) => a.cmd);
    expect(sent("float_browser_agent").at(-1)?.args).toEqual({ phone: true });
    expect(order.indexOf("float_browser_agent")).toBeLessThan(order.indexOf("float_browser_go"));
    await screen.findByRole("button", { name: "View as desktop" });
  });

  it("suggests the phone layout when the page is wider than the window", async () => {
    page = "https://example.com/";
    wide = true;
    render(BrowserPad);
    const button = await screen.findByRole("button", { name: "View as phone" });
    await waitFor(() => expect(button.getAttribute("title")).toContain("wider"));
    expect(button.classList.contains("suggest")).toBe(true);
  });
});
