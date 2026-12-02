import { describe, expect, it } from "vitest";
import { hasTextToolCall } from "./textToolCall";

describe("hasTextToolCall", () => {
  it("spots the tags models write a call in", () => {
    for (const text of [
      'ok <tool_call>{"name":"x"}</tool_call>',
      "<tool_call>",
      "<TOOL_CALL >",
      '<function_calls><invoke name="x"></invoke></function_calls>',
      '<invoke name="create_task">',
      "<tool_use>",
    ]) {
      expect(hasTextToolCall(text), text).toBe(true);
    }
  });

  it("leaves ordinary text alone", () => {
    for (const text of [
      "",
      "I called the tool and it worked.",
      "Use tool_call as the key name.",
      "a < b and b > c",
      "<toolbox>",
      "<invocation>",
    ]) {
      expect(hasTextToolCall(text), text).toBe(false);
    }
  });
});
