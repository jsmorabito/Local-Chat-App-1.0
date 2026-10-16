// A line-for-line port of how the current Obsidian LLM plugin writes a chat file, used to make
// stub "legacy" chats that match its real output byte for byte (build plan task 1.2). Ported
// from the plugin's src/services/ChatHistory.ts: buildFrontmatter (:154-186), messagesToMarkdown
// (:189-233), renderModelBlock/renderSkillBlock (:236-243), renderToolCallBlock (:249-261) and
// buildFileContent (:315-326), at plugin commit 3355a44. Quirks are kept on purpose, for
// example backslashes in titles aren't escaped.

export interface PluginChatFileMeta {
  type: "Chat";
  title: string;
  created: string;
  updated: string;
  model: string;
  provider: string;
  tags: string[];
  context?: string[];
  project?: string;
  agent?: boolean;
  localPaths?: { label: string; absPath: string; isDir: boolean }[];
}

export interface PluginMessage {
  role: "user" | "system" | "assistant";
  content: string;
}

export interface PluginToolCallRecord {
  name: string;
  input: Record<string, unknown>;
  result?: string;
}

export interface PluginChatInput {
  meta: PluginChatFileMeta;
  messages: PluginMessage[];
  selectedText?: string;
  toolCallsByTurn?: Map<number, PluginToolCallRecord[]>;
  skillsByTurn?: Map<number, string>;
  modelsByTurn?: Map<number, string>;
}

function buildFrontmatter(meta: PluginChatFileMeta): string {
  const lines: string[] = [
    `type: Chat`,
    `title: "${meta.title.replace(/"/g, '\\"')}"`,
    `created: "${meta.created}"`,
    `updated: "${meta.updated}"`,
    `model: "${meta.model}"`,
    `provider: "${meta.provider}"`,
    `tags:`,
    ...meta.tags.map((t) => `  - ${t}`),
  ];
  if (meta.project) {
    lines.push(`project: "${meta.project.replace(/"/g, '\\"')}"`);
  }
  if (meta.agent) {
    lines.push(`agent: true`);
  }
  if (meta.context?.length) {
    lines.push("context:");
    for (const link of meta.context) {
      lines.push(`  - "${link}"`);
    }
  }
  if (meta.localPaths?.length) {
    lines.push("localPaths:");
    for (const p of meta.localPaths) {
      lines.push(`  - label: "${p.label.replace(/"/g, '\\"')}"`);
      lines.push(`    absPath: "${p.absPath.replace(/"/g, '\\"')}"`);
      lines.push(`    isDir: ${p.isDir}`);
    }
  }
  return lines.join("\n");
}

function renderToolCallBlock(toolCalls: PluginToolCallRecord[]): string {
  const count = toolCalls.length;
  const label = count === 1 ? "1 tool call" : `${count} tool calls`;
  let block = `> [!info]- ${label}\n`;
  for (const tc of toolCalls) {
    const inputStr = JSON.stringify(tc.input);
    const truncated = inputStr.length > 300 ? inputStr.slice(0, 297) + "…" : inputStr;
    block += `>\n> **${tc.name}**\n> \`${truncated}\`\n`;
  }
  block += "\n";
  return block;
}

function messagesToMarkdown(input: PluginChatInput): string {
  const { messages, selectedText, toolCallsByTurn, skillsByTurn, modelsByTurn } = input;
  let body = "";
  let assistantIdx = 0;

  if (selectedText?.trim()) {
    body += `> [!quote] Selected text\n`;
    body += selectedText
      .split("\n")
      .map((l) => `> ${l}`)
      .join("\n");
    body += "\n\n";
  }

  for (const msg of messages) {
    if (msg.role === "system") continue;
    if (msg.role === "assistant") {
      body += `## Assistant\n\n`;
      const modelLabel = modelsByTurn?.get(assistantIdx);
      if (modelLabel) body += `> [!note]- ${modelLabel}\n\n`;
      const skillId = skillsByTurn?.get(assistantIdx);
      if (skillId) body += `> [!tip]- Skill: ${skillId}\n\n`;
      const toolCalls = toolCallsByTurn?.get(assistantIdx);
      if (toolCalls?.length) body += renderToolCallBlock(toolCalls);
      body += `${msg.content}\n\n`;
      assistantIdx++;
    } else {
      body += `## User\n\n${msg.content}\n\n`;
    }
  }

  return body.trimEnd();
}

/** The complete file the plugin would write for this chat. */
export function pluginWrite(input: PluginChatInput): string {
  return `---\n${buildFrontmatter(input.meta)}\n---\n\n${messagesToMarkdown(input)}`;
}
