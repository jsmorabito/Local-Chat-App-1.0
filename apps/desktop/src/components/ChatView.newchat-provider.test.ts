// @vitest-environment jsdom
// A new chat started with a provider other than the first keeps showing it once it opens.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import App from "../App.svelte";
import { fakeFs } from "../test-support/fake-fs";

describe("a new chat's provider picker", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
    window.location.hash = "";
  });

  it("still shows the provider that was picked after the first message is sent", async () => {
    window.location.hash = "";
    const fs = fakeFs(undefined, {
      settings: {
        providers: [
          { id: "p1", label: "OpenAI", preset: "openai", defaultModel: "gpt-4.1" },
          { id: "p2", label: "Ollama", preset: "ollama", defaultModel: "qwen3.5:9b" },
        ] as never,
      },
      extra: (cmd) => {
        if (cmd === "provider_request") return new Promise<void>(() => {});
        if (cmd === "list_processes") return [];
        throw new Error(`unexpected ${cmd}`);
      },
    });
    // Every version of the chat file as it was written: the first must already name the provider.
    const writes: string[] = [];
    const set = fs.files.set.bind(fs.files);
    fs.files.set = (k, v) => {
      if (k.endsWith(".md")) writes.push(v);
      return set(k, v);
    };
    const user = userEvent.setup();
    render(App);
    const picker = (await screen.findByLabelText("Provider")) as HTMLSelectElement;
    await user.selectOptions(picker, "p2");
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Hello{Enter}");
    await waitFor(() => expect([...fs.files.keys()].some((k) => k.endsWith(".md"))).toBe(true));
    const file = [...fs.files.entries()].find(([k]) => k.endsWith(".md"))![1];
    expect(file).toContain('provider: "p2"');
    expect(writes[0]).toContain('provider: "p2"');
    await waitFor(() =>
      expect((screen.getByLabelText("Provider") as HTMLSelectElement).value).toBe("p2"),
    );
  });
});
