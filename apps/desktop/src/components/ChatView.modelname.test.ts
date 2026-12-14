// @vitest-environment jsdom
// A llama.cpp server names its model by file path; the chat shows the file's name.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const PATH = "/private/tmp/models/Ternary-Bonsai-2-9B-PQ2_0.gguf";

const CHAT = `---
type: Chat
title: "Path model"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: "${PATH}"
provider: "p-3"
tags:
  - llm-chats
chat-format: 1
id: "11111111-2222-4333-8444-555555555556"
permission-mode: "manual"
---

## User

<!-- chat:msg {"id":"m_00000001","time":"2026-10-16T09:00:00.000Z"} -->
Hello
`;

describe("model names that are file paths", () => {
  beforeEach(() => {
    const fs = fakeFs(undefined, {
      settings: {
        providers: [
          {
            id: "p-3",
            label: "llama.cpp server",
            preset: "generic",
            baseUrl: "http://localhost:8080/v1",
            defaultModel: PATH,
          },
        ],
      },
    });
    fs.files.set("lib-1/path.md", CHAT);
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("shows the file's name but keeps the full id as the value", async () => {
    render(ChatView, { chatId: "lib-1/path.md" });
    const model = (await screen.findByLabelText("Model")) as HTMLSelectElement;
    await waitFor(() => expect(model.value).toBe(PATH));
    expect(model.selectedOptions[0]?.textContent).toBe("Ternary-Bonsai-2-9B-PQ2_0");
    expect(screen.queryByText(PATH)).toBeNull();
  });
});
