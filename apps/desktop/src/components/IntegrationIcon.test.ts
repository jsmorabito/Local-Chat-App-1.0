// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { ICONS } from "../lib/icons";
import IntegrationIcon from "./IntegrationIcon.svelte";

describe("IntegrationIcon", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("shows the site's favicon once found, and the drawn icon until then", async () => {
    mockIPC((cmd) => (cmd === "service_icon" ? "data:image/png;base64,AAAA" : null));
    const { container } = render(IntegrationIcon, { icon: "vault", site: "https://one.test" });
    expect(container.querySelector("svg")).toBeTruthy();
    await waitFor(() =>
      expect(container.querySelector("img")?.getAttribute("src")).toContain("AAAA"),
    );
    expect(container.querySelector("svg")).toBeNull();
  });

  it("keeps the drawn icon when the site has none", async () => {
    mockIPC(() => null);
    const { container } = render(IntegrationIcon, { icon: "globe", site: "https://two.test" });
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).toBeTruthy();
  });

  it("draws a plug, not the terminal, for a connected service without a favicon", () => {
    mockIPC(() => null);
    const { container } = render(IntegrationIcon, { icon: "plug" });
    expect(container.querySelector("svg path")?.getAttribute("d")).toBe(ICONS.plug[0]![1].d);
    expect(container.querySelector("svg rect")).toBeNull();
  });

  it("looks again after a lookup that found nothing", async () => {
    let calls = 0;
    mockIPC((cmd) => {
      if (cmd !== "service_icon") return null;
      calls += 1;
      return calls === 1 ? null : "data:image/png;base64,BBBB";
    });
    const first = render(IntegrationIcon, { icon: "globe", site: "https://three.test" });
    await waitFor(() => expect(calls).toBe(1));
    first.unmount();
    const { container } = render(IntegrationIcon, { icon: "globe", site: "https://three.test" });
    await waitFor(() =>
      expect(container.querySelector("img")?.getAttribute("src")).toContain("BBBB"),
    );
  });
});
