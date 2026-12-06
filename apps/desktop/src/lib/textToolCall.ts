// Some models write a tool call out as text (`<tool_call>{"name": …}</tool_call>`) when they
// weren't given the tool, and then go on to say it worked. Nothing ran, so the reply must not
// read as a success.

/** Tags models use for a call written as text. */
const TEXT_CALL = /<(tool_call|function_calls|tool_use|invoke)[\s>]/i;

/** Whether the text holds a tool call written out as text. */
export function hasTextToolCall(text: string): boolean {
  return TEXT_CALL.test(text);
}

/** What the reply says when it ends with one and no tool really ran. */
export const TEXT_TOOL_CALL_ERROR =
  "The model wrote a tool call as text, so nothing ran and nothing was changed. Its tools may not have reached it. Try again, or check Settings › Integrations.";
