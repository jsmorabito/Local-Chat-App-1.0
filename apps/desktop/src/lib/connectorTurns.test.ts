// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { callTool } from "./connectorData";

afterEach(() => clearMocks());

describe("calls from one window", () => {
  it("run three at a time, and the rest wait their turn", async () => {
    const answers: (() => void)[] = [];
    mockIPC(
      () => new Promise((resolve) => answers.push(() => resolve({ status: "ok", result: "1" }))),
    );
    const calls = Array.from({ length: 5 }, () => callTool("Task App", "list_issues", {}));
    await vi.waitFor(() => expect(answers).toHaveLength(3));
    answers[0]!();
    await vi.waitFor(() => expect(answers).toHaveLength(4));
    answers[1]!();
    await vi.waitFor(() => expect(answers).toHaveLength(5));
    answers.slice(2).forEach((answer) => answer());
    expect(await Promise.all(calls)).toEqual([1, 1, 1, 1, 1]);
  });
});
