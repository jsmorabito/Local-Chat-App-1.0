import type { ToolPart } from "@local-chat/chat-format";
import { describe, expect, it } from "vitest";
import type { Message } from "@local-chat/chat-format";
import {
  collectIssues,
  createdIssue,
  issuesIn,
  issuesKey,
  priorityName,
  stateIcon,
} from "./issues";

const issue = {
  identifier: "TAS-4",
  title: "Plugins",
  priority: 0,
  state: { name: "Backlog", type: "backlog", color: "#8a919e" },
  url: "https://t.example/issue/TAS-4",
};

describe("issues from tool results", () => {
  it("finds one issue, a list, and issues nested in a result", () => {
    expect(issuesIn(JSON.stringify(issue))).toHaveLength(1);
    expect(
      issuesIn(JSON.stringify({ issues: [issue, { ...issue, identifier: "TAS-5" }] })),
    ).toHaveLength(2);
    expect(issuesIn("not json")).toEqual([]);
    expect(issuesIn(JSON.stringify({ identifier: "nope", title: "x" }))).toEqual([]);
  });

  it("knows a created issue only when the call worked", () => {
    const call = (status: "ok" | "error"): ToolPart => ({
      type: "tool",
      name: "task-app__create_issue",
      meta: { status },
      input: {},
      result: JSON.stringify(issue),
    });
    expect(createdIssue(call("ok"))?.identifier).toBe("TAS-4");
    expect(createdIssue(call("error"))).toBeNull();
    expect(createdIssue({ ...call("ok"), name: "get_issue" })).toBeNull();
  });

  it("names priorities and draws a coloured status icon", () => {
    expect(priorityName(0)).toBe("No priority");
    expect(priorityName(2)).toBe("High");
    expect(stateIcon("completed", "#112233")).toContain('fill="#112233"');
    expect(stateIcon("started", "red; x")).not.toContain("red");
  });

  const msg = (...results: string[]): Message =>
    ({
      role: "assistant",
      parts: results.map((result) => ({ type: "tool", name: "x", meta: {}, input: {}, result })),
    }) as unknown as Message;

  it("keeps an issue's status when a later result mentions it without one", () => {
    const child = { identifier: "TAS-4", title: "Plugins (child)" };
    const map = collectIssues([
      msg(JSON.stringify([issue])),
      msg(JSON.stringify({ identifier: "TAS-9", title: "Parent", children: [child] })),
    ]);
    expect(map.get("TAS-4")?.state?.name).toBe("Backlog");
    expect(map.get("TAS-4")?.title).toBe("Plugins (child)");
    expect(map.get("TAS-9")).toBeTruthy();
  });

  it("changes its key only when a tool result is added or changed", () => {
    const a = msg(JSON.stringify(issue));
    const typing = {
      role: "assistant",
      parts: [{ type: "text", text: "hi" }],
    } as unknown as Message;
    const before = issuesKey([a]);
    expect(issuesKey([a, typing])).toBe(before);
    expect(issuesKey([a, msg("{}")])).not.toBe(before);
  });
});
