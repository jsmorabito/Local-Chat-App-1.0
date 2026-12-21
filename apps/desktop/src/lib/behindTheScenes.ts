// What the next message in a chat would send to the model, split into parts, for the "Behind the
// scenes" dialog. It mirrors how `streamReply` puts a request together, without sending it.
import type { ToolDefinition } from "@local-chat/providers";
import type { Chat } from "@local-chat/chat-format";
import { combineSystem } from "./projectContext";
import { toProviderMessages } from "./streamReply";
import { TOOL_RESULTS_NOTE, WORK_GUIDANCE, modelSteering } from "./tools";

export interface PromptPart {
  label: string;
  text: string;
}

export interface ToolSize {
  name: string;
  /** Characters in the description and input schema, as sent. */
  chars: number;
}

export interface Breakdown {
  /** The system prompt, in the order it is sent. */
  parts: PromptPart[];
  systemChars: number;
  /** Largest first. */
  tools: ToolSize[];
  toolChars: number;
  messageCount: number;
  messageChars: number;
  totalChars: number;
  /** A rough guess (4 characters a token); the model's own count differs. */
  approxTokens: number;
}

export interface BreakdownInput {
  chat: Chat;
  /** Instructions, memory, project and folder notes read when a reply starts. */
  context: string;
  /** The default from Settings, used when the chat has no prompt of its own. */
  defaultPrompt: string | null;
  tools: ToolDefinition[];
  /** The model the request goes to; some models are given extra steering. */
  model?: string;
}

export function approxTokens(chars: number): number {
  return Math.ceil(chars / 4);
}

export function describeRequest(input: BreakdownInput): Breakdown {
  const fields = input.chat.frontmatter.fields;
  const own = fields.systemPrompt?.trim() ? fields.systemPrompt : undefined;
  const parts: PromptPart[] = [];
  if (input.context.trim())
    parts.push({ label: "Instructions, memory, project and folders", text: input.context.trim() });
  const prompt = own ?? input.defaultPrompt?.trim();
  if (prompt)
    parts.push({
      label: own ? "System prompt for this chat" : "Default system prompt (Settings)",
      text: prompt.trim(),
    });
  if (fields.summary)
    parts.push({
      label: "Summary of earlier messages (sent once the chat is long)",
      text: fields.summary.trim(),
    });
  const steering = modelSteering(input.model);
  if (input.tools.length > 0) {
    parts.push({ label: "How to work with tools", text: WORK_GUIDANCE });
    if (steering) parts.push({ label: "Extra steering for this model", text: steering });
    parts.push({ label: "Note about tool results", text: TOOL_RESULTS_NOTE });
  }

  // Same joining as the real request, so the size matches.
  const systemChars = (
    combineSystem(
      input.context,
      [
        own ?? input.defaultPrompt ?? "",
        fields.summary ?? "",
        ...(input.tools.length > 0 ? [WORK_GUIDANCE, steering, TOOL_RESULTS_NOTE] : []),
      ]
        .filter((s) => s.trim() !== "")
        .join("\n\n"),
    ) ?? ""
  ).length;

  const tools = input.tools
    .map((t) => ({
      name: t.name,
      chars: t.description.length + JSON.stringify(t.inputSchema).length,
    }))
    .sort((a, b) => b.chars - a.chars);
  const toolChars = tools.reduce((sum, t) => sum + t.chars, 0);
  const messages = toProviderMessages(input.chat);
  const messageChars = messages.reduce(
    (sum, m) => sum + m.content.reduce((n, c) => n + (c.type === "text" ? c.text.length : 0), 0),
    0,
  );
  const totalChars = systemChars + toolChars + messageChars;
  return {
    parts,
    systemChars,
    tools,
    toolChars,
    messageCount: messages.length,
    messageChars,
    totalChars,
    approxTokens: approxTokens(totalChars),
  };
}
