// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import { searchChats } from "./backend";

describe("search command", () => {
  afterEach(() => clearMocks());

  it("passes the query to Rust and returns its hits", async () => {
    const calls: unknown[] = [];
    const hit = {
      libraryId: "lib-1",
      path: "LLM Chats/saturn.md",
      title: "Saturn V",
      snippet: "…three stages…",
      updatedMs: 1,
      score: 3,
    };
    mockIPC((cmd, args) => {
      calls.push({ cmd, args });
      return { hits: [hit], total: 1 };
    });
    const query = { text: '"three stages"', libraryIds: ["lib-1"], fromMs: 0 };
    expect(await searchChats(query)).toEqual({ hits: [hit], total: 1 });
    expect(calls).toEqual([{ cmd: "search_chats", args: { query } }]);
  });

  it("finds nothing outside the desktop app", async () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    expect(await searchChats({ text: "x" })).toEqual({ hits: [], total: 0 });
  });
});
