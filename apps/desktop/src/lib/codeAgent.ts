// What a coding chat sends with each message (docs/coding-agent.md). Its tools and their limits
// are in Rust (code_tools.rs).
import { codeFolderInfo } from "./backend";

export const INTERFACER_AGENT = "interfacer";
/** The file tools of a coding chat (`code_tools.rs`). */
const CODE_TOOLS = ["code_read", "code_list", "code_search", "code_edit", "code_write"];

/**
 * The chosen tools of a provider, with what a coding chat can't do without. You can't tick the
 * code tools, so a provider set to send only some tools would otherwise get none of them.
 */
export function codingSelection(
  allowed: string[] | undefined,
  codeFolder: string | undefined,
): string[] | undefined {
  return allowed && codeFolder !== undefined ? [...allowed, ...CODE_TOOLS] : allowed;
}

/** Coding tasks take far more steps than a question does. */
export const CODE_MAX_TOOL_STEPS = 100;

const GUIDANCE = `# Coding

You work in one code folder with the code_* tools and run_command. Paths are relative to it.
- Look before you change: find the code with code_list and code_search, and read a file before editing it.
- Make the smallest change that does the job, in the style of the code around it.
- After a change, run the project's checks or tests if you can, and say plainly what failed or what you didn't run.
- Don't commit, push or delete files unless the user asks.`;

export async function codeContext(folderId: string): Promise<{ text: string; notices: string[] }> {
  const folder = await codeFolderInfo(folderId);
  if (!folder)
    return {
      text: "# Coding\n\nThis chat's code folder can't be found, so you have no files. Tell the user to choose the folder again.",
      notices: ["This chat's code folder wasn't found. Choose it again at the top of the chat."],
    };
  const parts = [`${GUIDANCE}\n\nThe code folder is ${folder.path}.`];
  if (folder.instructions)
    parts.push(
      `## ${folder.instructionsName}, the project's own instructions\n\n${folder.instructions.trim()}`,
    );
  return { text: parts.join("\n\n"), notices: [] };
}
