// The agent folder: the one folder every model starts from. Its AGENTS.md is read at the start of
// every reply as the model's standing instructions, and the model is told to put the reports and
// files it makes there. It is an ordinary library (an approved folder, usually a vault), chosen in
// Settings › Libraries; only the choice is stored, as `agentLibrary` in the settings.
import { listSkills, readReferenceFile } from "./backend";
import type { Library, Settings, SkillInfo } from "./backend";
import type { ReferenceReader } from "./projectContext";

/** The file in the agent folder that holds the instructions. */
export const AGENT_FILE = "AGENTS.md";
/** Where reports and other files the model makes go, inside the agent folder. */
export const REPORTS_FOLDER = "Reports";

/** The settings the agent folder reads: which library, and the folder reports go in. */
type AgentSettings = Pick<Settings, "libraries"> & {
  agentLibrary?: unknown;
  agentReportsFolder?: unknown;
};

/**
 * The folder in the agent folder where the model saves what it makes: the chosen one, tidied to a
 * plain relative path (no leading or trailing slash, no `..`, no hidden folders), else `Reports`.
 */
export function reportsFolder(settings: Pick<AgentSettings, "agentReportsFolder">): string {
  const raw = typeof settings.agentReportsFolder === "string" ? settings.agentReportsFolder : "";
  const parts = raw
    .replace(/\\/g, "/")
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === "." || p === ".." || p.startsWith("."))) {
    return REPORTS_FOLDER;
  }
  return parts.join("/");
}
/** Most characters of the instructions sent with a reply; a longer file is cut. */
export const AGENT_FILE_LIMIT = 12000;

/** The library chosen as the agent folder, if it is still one of the user's libraries. */
export function agentLibrary(settings: AgentSettings): Library | undefined {
  const id = typeof settings.agentLibrary === "string" ? settings.agentLibrary : null;
  return id ? settings.libraries.find((l) => l.id === id) : undefined;
}

/** Most skills named in the prompt, and the longest description of each. */
const SKILL_LIST_LIMIT = 40;
const SKILL_DESCRIPTION_LIMIT = 200;

/** The skills in the agent folder, one line each, for the model to pick from. */
function skillsText(lib: Library, skills: SkillInfo[]): string {
  if (skills.length === 0) return "";
  const lines = skills.slice(0, SKILL_LIST_LIMIT).map((s) => {
    const d = s.description.replace(/\s+/g, " ").trim();
    const short =
      d.length > SKILL_DESCRIPTION_LIMIT ? `${d.slice(0, SKILL_DESCRIPTION_LIMIT)}…` : d;
    return short ? `- ${s.name}: ${short}` : `- ${s.name}`;
  });
  if (skills.length > SKILL_LIST_LIMIT)
    lines.push(`- … and ${skills.length - SKILL_LIST_LIMIT} more`);
  return (
    `## Skills\n\nThe library "${lib.label}" has skills: written instructions for kinds of task. ` +
    `When a task matches one, call read_skill with its name (and library "${lib.label}") and follow it.\n\n` +
    lines.join("\n")
  );
}

/**
 * The agent folder's part of the system prompt: where it is, where to put what the model makes,
 * and the instructions file when there is one. Empty when no agent folder is chosen.
 */
export async function agentContext(
  settings: AgentSettings,
  read: ReferenceReader = readReferenceFile,
  skills: (library: string) => Promise<SkillInfo[]> = listSkills,
): Promise<{ text: string; notices: string[] }> {
  const lib = agentLibrary(settings);
  if (!lib) return { text: "", notices: [] };
  const notices: string[] = [];
  const intro =
    `# Agent folder\n\nYour agent folder is the library "${lib.label}". Your standing instructions ` +
    `are in its ${AGENT_FILE}. Save every report, summary or other file you make in this folder, ` +
    `under ${reportsFolder(settings)}/, using create_note with library "${lib.label}", and look there first ` +
    `for the information you need.`;
  const skillList = await skills(lib.id).then(
    (list) => skillsText(lib, list),
    () => "",
  );
  try {
    const { text, truncated } = await read(lib.id, AGENT_FILE);
    const cut = text.length > AGENT_FILE_LIMIT;
    const body = cut ? text.slice(0, AGENT_FILE_LIMIT) : text;
    if (cut || truncated)
      notices.push(
        `${AGENT_FILE} in the agent folder is long, so only its first ${AGENT_FILE_LIMIT.toLocaleString()} characters were sent.`,
      );
    return {
      text: [intro, skillList, body.trim() ? `## ${AGENT_FILE}\n\n${body.trim()}` : ""]
        .filter(Boolean)
        .join("\n\n"),
      notices,
    };
  } catch {
    // No instructions file (yet): the folder is still where reports go.
    return { text: [intro, skillList].filter(Boolean).join("\n\n"), notices };
  }
}
