// A copy of how the current Obsidian LLM plugin reads a chat file, used to test that the
// plugin can still open files this project writes. Ported from the plugin's
// src/services/ChatHistory.ts:264-312 and :402-418 (see docs/plugin-findings.md).
import { parse as parseYaml } from "yaml";

export type PluginMessage = { role: "user" | "assistant"; content: string };

export function pluginLoad(content: string) {
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!fmMatch) throw new Error("Invalid chat file format");
  const meta = parseYaml(fmMatch[1]!) as Record<string, unknown>;
  const rawBody = fmMatch[2]!.trim();
  const messages: PluginMessage[] = [];
  const parts = rawBody.split(/\n?## (User|Assistant)\n\n?/);
  for (let i = 1; i < parts.length; i += 2) {
    const role = parts[i] === "User" ? "user" : "assistant";
    let text = (parts[i + 1] ?? "").trim();
    if (role === "assistant") {
      text = text.replace(/^> \[!note\]- [^\n]+\n\n?/, "").trim();
      text = text.replace(/^> \[!tip\]-? Skill: [^\n]+\n\n?/, "").trim();
      text = text.replace(/^> \[!info\]-? \d+ tool calls?\n(?:>[ \t]?[^\n]*\n)*\n?/, "").trim();
    }
    if (text) messages.push({ role, content: text });
  }
  const models: string[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    if (parts[i] !== "Assistant") continue;
    const m = (parts[i + 1] ?? "").trimStart().match(/^> \[!note\]- ([^\n]+)/);
    if (m) models.push(m[1]!.trim());
  }
  return { meta, messages, models };
}
