// @vitest-environment jsdom
// Tools go with a reply only when the provider and model should get them (lib/toolPolicy).
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NO_EXPERIMENTS, type Experimental, type ProviderConfig } from "../lib/backend";
import type { HttpEvent } from "../lib/rustFetch";
import { fakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const chat = (provider: string, model: string) => `---
type: Chat
title: "Tools"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: "${model}"
provider: "${provider}"
tags:
  - llm-chats
chat-format: 1
id: "11111111-2222-4333-8444-555555555557"
permission-mode: "manual"
---

## User

<!-- chat:msg {"id":"m_00000001","time":"2026-10-16T09:00:00.000Z"} -->
Hello
`;

const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

describe("sending tools", () => {
  let bodies: { model: string; tools?: unknown[] }[];
  // The settings the fake backend serves, so a test can change one after the window opened.
  let live: { providers: ProviderConfig[]; experimental: Experimental };

  function setup(
    provider: Omit<ProviderConfig, "id" | "label">,
    model: string,
    experimental: Partial<Experimental> = {},
  ) {
    bodies = [];
    live = {
      providers: [{ id: "p-1", label: "Local", defaultModel: model, ...provider }],
      experimental: { ...NO_EXPERIMENTS, ...experimental },
    };
    const fs = fakeFs(undefined, {
      settings: live,
      tools: [
        {
          name: "get_weather",
          description: "Weather",
          inputSchema: { type: "object" },
          kind: "read",
        },
      ],
      extra: (cmd, args) => {
        if (cmd !== "provider_request") throw new Error(`unexpected ${cmd}`);
        const channel = args.onEvent as { onmessage: (e: HttpEvent) => void };
        // A local server's model list is asked for too; only chat requests carry a body.
        const listing = args.path === "models";
        if (!listing) bodies.push(JSON.parse(args.body as string));
        setTimeout(() => {
          channel.onmessage({ type: "head", status: 200, headers: [] });
          channel.onmessage({ type: "chunk", data: listing ? '{"data":[]}' : sse });
          channel.onmessage({ type: "end" });
        }, 0);
        return Promise.resolve(null);
      },
    });
    fs.files.set("lib-1/tools.md", chat("p-1", model));
  }

  beforeEach(() => {
    bodies = [];
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  async function send() {
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/tools.md" });
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    await user.type(box, "Hi{Enter}");
    await waitFor(() => expect(bodies.length).toBeGreaterThan(0));
    return bodies[0]!;
  }

  it("sends none to a local llama.cpp server by default", async () => {
    setup(
      { preset: "generic", baseUrl: "http://localhost:8080/v1" },
      "/models/Ternary-Bonsai-2-9B-PQ2_0.gguf",
    );
    expect((await send()).tools).toBeUndefined();
  });

  it("sends them once the provider is set to always", async () => {
    setup(
      { preset: "generic", baseUrl: "http://localhost:8080/v1", useTools: true },
      "/models/Ternary-Bonsai-2-9B-PQ2_0.gguf",
      { subagents: true },
    );
    expect(
      (((await send()).tools ?? []) as { function: { name: string } }[]).map(
        (t) => t.function.name,
      ),
    ).toEqual(["get_weather", "delegate"]);
  });

  it("sends them to a cloud provider", async () => {
    setup({ preset: "openai" }, "gpt-4.1", { subagents: true });
    expect(
      (((await send()).tools ?? []) as { function: { name: string } }[]).map(
        (t) => t.function.name,
      ),
    ).toEqual(["get_weather", "delegate"]);
  });

  it("picks up a switch turned on in Settings when the window is focused again", async () => {
    setup({ preset: "openai" }, "gpt-4.1");
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/tools.md" });
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    live.experimental = { ...live.experimental, subagents: true };
    window.dispatchEvent(new Event("focus"));
    await new Promise((r) => setTimeout(r, 50));
    await user.type(box, "Hi{Enter}");
    await waitFor(() => expect(bodies.length).toBeGreaterThan(0));
    const names = ((bodies[0]!.tools ?? []) as { function: { name: string } }[]).map(
      (t) => t.function.name,
    );
    expect(names).toEqual(["get_weather", "delegate"]);
  });

  it("leaves out the delegate tool until helpers are turned on", async () => {
    setup({ preset: "openai" }, "gpt-4.1");
    expect(
      (((await send()).tools ?? []) as { function: { name: string } }[]).map(
        (t) => t.function.name,
      ),
    ).toEqual(["get_weather"]);
  });

  it("says so once when you switch to a model that gets no tools", async () => {
    const user = userEvent.setup();
    bodies = [];
    const fs = fakeFs(undefined, {
      settings: {
        providers: [
          { id: "p-8", label: "Cloud", preset: "openai", defaultModel: "gpt-4.1" },
          {
            id: "p-9",
            label: "llama.cpp server",
            preset: "generic",
            baseUrl: "http://localhost:8080/v1",
            defaultModel: "/models/Ternary-Bonsai-2-9B-PQ2_0.gguf",
          },
        ],
      },
    });
    fs.files.set("lib-1/notice.md", chat("p-8", "gpt-4.1"));
    render(ChatView, { chatId: "lib-1/notice.md" });
    const provider = (await screen.findByLabelText("Provider")) as HTMLSelectElement;
    await waitFor(() => expect(provider.value).toBe("p-8"));
    expect(screen.queryByText(/Tools are off for/)).toBeNull();
    await user.selectOptions(provider, "p-9");
    expect(
      await screen.findByText(/Tools are off for Ternary-Bonsai-2-9B-PQ2_0/, {}, { timeout: 4000 }),
    ).toBeTruthy();
  });

  it("sends only the tools chosen for the provider", async () => {
    bodies = [];
    const fs = fakeFs(undefined, {
      settings: {
        providers: [
          {
            id: "p-7",
            label: "Picked",
            preset: "openai",
            defaultModel: "gpt-4.1",
            useTools: true,
            allowedTools: ["read_note"],
          },
        ],
      },
      tools: [
        { name: "read_note", description: "Read", inputSchema: { type: "object" }, kind: "read" },
        {
          name: "mcp__Linear__list",
          description: "List",
          inputSchema: { type: "object" },
          kind: "read",
        },
      ],
      extra: (cmd, args) => {
        if (cmd !== "provider_request") throw new Error(`unexpected ${cmd}`);
        bodies.push(JSON.parse(args.body as string));
        const channel = args.onEvent as { onmessage: (e: HttpEvent) => void };
        setTimeout(() => {
          channel.onmessage({ type: "head", status: 200, headers: [] });
          channel.onmessage({ type: "chunk", data: sse });
          channel.onmessage({ type: "end" });
        }, 0);
        return Promise.resolve(null);
      },
    });
    fs.files.set("lib-1/picked.md", chat("p-7", "gpt-4.1"));
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/picked.md" });
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    await user.type(box, "Hi{Enter}");
    await waitFor(() => expect(bodies.length).toBeGreaterThan(0));
    const names = ((bodies[0]!.tools ?? []) as { function: { name: string } }[]).map(
      (t) => t.function.name,
    );
    expect(names).toEqual(["read_note"]);
  });

  it("sends the code tools in a coding chat, whatever was chosen for the provider", async () => {
    bodies = [];
    const tool = (name: string) => ({
      name,
      description: name,
      inputSchema: { type: "object" },
      kind: "read",
    });
    const fs = fakeFs(undefined, {
      settings: {
        providers: [
          {
            id: "p-7",
            label: "Picked",
            preset: "openai",
            defaultModel: "gpt-4.1",
            useTools: true,
            allowedTools: ["run_command"],
          },
        ],
      },
      tools: [tool("code_read"), tool("code_edit"), tool("run_command"), tool("web_search")],
      extra: (cmd, args) => {
        if (cmd === "code_folder_info") return null;
        if (cmd !== "provider_request") throw new Error(`unexpected ${cmd}`);
        bodies.push(JSON.parse(args.body as string));
        const channel = args.onEvent as { onmessage: (e: HttpEvent) => void };
        setTimeout(() => {
          channel.onmessage({ type: "head", status: 200, headers: [] });
          channel.onmessage({ type: "chunk", data: sse });
          channel.onmessage({ type: "end" });
        }, 0);
        return Promise.resolve(null);
      },
    });
    fs.files.set(
      "lib-1/code.md",
      chat("p-7", "gpt-4.1").replace("chat-format: 1\n", 'code-folder: "code-1"\nchat-format: 1\n'),
    );
    const user = userEvent.setup();
    render(ChatView, { chatId: "lib-1/code.md" });
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    await user.type(box, "Hi{Enter}");
    await waitFor(() => expect(bodies.length).toBeGreaterThan(0));
    const names = ((bodies[0]!.tools ?? []) as { function: { name: string } }[]).map(
      (t) => t.function.name,
    );
    expect(names).toEqual(["code_read", "code_edit", "run_command"]);
  });

  it("sends none when a cloud provider is set to off", async () => {
    setup({ preset: "openai", useTools: false }, "gpt-4.1");
    expect((await send()).tools).toBeUndefined();
  });
});
