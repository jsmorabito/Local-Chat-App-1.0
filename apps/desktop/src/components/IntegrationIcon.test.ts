// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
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
});
