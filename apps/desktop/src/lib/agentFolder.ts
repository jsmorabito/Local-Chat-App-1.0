// The agent folder: the one folder every model starts from. Its AGENTS.md is read at the start of
// every reply as the model's standing instructions, and the model is told to put the reports and
// files it makes there. It is an ordinary library (an approved folder, usually a vault), chosen in
// Settings › Libraries; only the choice is stored, as `agentLibrary` in the settings.
import { readReferenceFile } from "./backend";
import type { Library, Settings } from "./backend";
import type { ReferenceReader } from "./projectContext";

/** The file in the agent folder that holds the instructions. */
export const AGENT_FILE = "AGENTS.md";
/** Where reports and other files the model makes go, inside the agent folder. */
export const REPORTS_FOLDER = "Reports";
/** Most characters of the instructions sent with a reply; a longer file is cut. */
export const AGENT_FILE_LIMIT = 12000;

/** The library chosen as the agent folder, if it is still one of the user's libraries. */
export function agentLibrary(
  settings: Pick<Settings, "libraries"> & { agentLibrary?: unknown },
): Library | undefined {
  const id = typeof settings.agentLibrary === "string" ? settings.agentLibrary : null;
  return id ? settings.libraries.find((l) => l.id === id) : undefined;
}

/**
 * The agent folder's part of the system prompt: where it is, where to put what the model makes,
 * and the instructions file when there is one. Empty when no agent folder is chosen.
 */
export async function agentContext(
  settings: Pick<Settings, "libraries"> & { agentLibrary?: unknown },
  read: ReferenceReader = readReferenceFile,
): Promise<{ text: string; notices: string[] }> {
  const lib = agentLibrary(settings);
  if (!lib) return { text: "", notices: [] };
  const notices: string[] = [];
  const intro =
    `# Agent folder\n\nYour agent folder is the library "${lib.label}". Your standing instructions ` +
    `are in its ${AGENT_FILE}. Save every report, summary or other file you make in this folder, ` +
    `under ${REPORTS_FOLDER}/, using create_note with library "${lib.label}", and look there first ` +
    `for the information you need.`;
  try {
    const { text, truncated } = await read(lib.id, AGENT_FILE);
    const cut = text.length > AGENT_FILE_LIMIT;
    const body = cut ? text.slice(0, AGENT_FILE_LIMIT) : text;
    if (cut || truncated)
      notices.push(
        `${AGENT_FILE} in the agent folder is long, so only its first ${AGENT_FILE_LIMIT.toLocaleString()} characters were sent.`,
      );
    return {
      text: body.trim() ? `${intro}\n\n## ${AGENT_FILE}\n\n${body.trim()}` : intro,
      notices,
    };
  } catch {
    // No instructions file (yet): the folder is still where reports go.
    return { text: intro, notices };
  }
}
