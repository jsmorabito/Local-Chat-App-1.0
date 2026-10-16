// A copy of how the current Obsidian LLM plugin reads a chat file, used to test that the
// plugin can still open files this project writes. Ported from the plugin's
// src/services/ChatHistory.ts:264-312, :402-418, and the per-turn parsers at :424-515
// (see docs/plugin-findings.md).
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

/** The plugin's per-turn skill and tool-call parsing (ChatHistory.ts:424-515). */
export function pluginTurnData(content: string) {
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!fmMatch) throw new Error("Invalid chat file format");
  const rawBody = fmMatch[2]!.trim();
  const parts = rawBody.split(/\n?## (User|Assistant)\n\n?/);
  const skills = new Map<number, string>();
  const tools = new Map<number, { name: string; input: Record<string, unknown> }[]>();
  let assistantIdx = 0;
  for (let i = 1; i < parts.length; i += 2) {
    if (parts[i] !== "Assistant") continue;
    const section = (parts[i + 1] ?? "").trimStart();
    const skill = section.match(/^> \[!tip\]-? Skill: ([^\n]+)/m);
    if (skill) skills.set(assistantIdx, skill[1]!.trim());
    const infoIdx = section.search(/^> \[!info\]-/m);
    if (infoIdx !== -1) {
      const calloutLines: string[] = [];
      for (const line of section.slice(infoIdx).split("\n")) {
        if (line.startsWith(">")) calloutLines.push(line);
        else break;
      }
      const calls: { name: string; input: Record<string, unknown> }[] = [];
      let currentName: string | null = null;
      for (const line of calloutLines) {
        const nameMatch = line.match(/^> \*\*(.+)\*\*$/);
        const inputMatch = line.match(/^> `(.+)`$/);
        if (nameMatch) {
          currentName = nameMatch[1]!;
        } else if (inputMatch && currentName) {
          let input: Record<string, unknown> = {};
          try {
            input = JSON.parse(inputMatch[1]!.replace(/…$/, "")) as Record<string, unknown>;
          } catch {
            // ignore malformed JSON, as the plugin does
          }
          calls.push({ name: currentName, input });
          currentName = null;
        }
      }
      if (calls.length) tools.set(assistantIdx, calls);
    }
    assistantIdx++;
  }
  return { skills, tools };
}
