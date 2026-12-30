// Runs one helper for the `delegate` tool: makes a chat file tagged `subagent` next to its parent,
// starts it with the task text only (plus the same standing instructions), and returns the final
// answer. Its tool calls go through the gate in an unattended mode that is never wider than the
// parent's (`helperMode`), and it has no `delegate` of its own, so helpers don't nest.
import { codeContext, codingSelection } from "./codeAgent";
import { agentContext } from "./agentFolder";
import { shareApprovals, type ProviderConfig, type Settings } from "./backend";
import type { ToolHost } from "./tools";
import { createChatFile, keyOf, openChatFile, type ChatRef } from "./chats";
import { gateHost } from "./gateHost";
import { helperProvider, pickHelperModel } from "./helperModel";
import { onDemandTools } from "./toolCatalog";
import { messageText } from "./messageParts";
import { createProvider } from "./providerFactory";
import {
  HELPER_MAX_STEPS,
  HELPER_TIMEOUT_MS,
  SUBAGENT_TAG,
  helperMode,
  type HelperResult,
  type HelperRunner,
} from "./subagent";
import { startStream, stopStream } from "./streams";
import { restrictTools, toolsEnabled } from "./toolPolicy";

export interface HelperContext {
  /** The chat that is delegating. */
  parent: ChatRef;
  /** The parent's permission mode. */
  mode: string;
  config: ProviderConfig;
  model: string;
  settings: Settings;
}

/** The parts of a run a test can swap. */
export interface HelperDeps {
  makeProvider: typeof createProvider;
  stream: typeof startStream;
  /** Stops the helper's reply (the parent's stop button, or the time limit). */
  stop?: typeof stopStream;
}

export function helperNote(mode: ReturnType<typeof helperMode>, tools = true): string {
  if (!tools)
    return "You are a helper: another assistant handed you one task, and you can't talk to the user or to it. You have no tools in this run, so work from the task text alone and say in your reply what you couldn't do without them. Put everything it asked for in your final reply, which is all it will see.";
  return [
    "You are a helper: another assistant handed you one task, and you can't talk to the user or to it. Do the task and put everything it asked for in your final reply, which is all it will see.",
    mode === "unattended:accept-edits"
      ? "You can read and write notes. Anything that needs approval is refused; say in your reply what you couldn't do."
      : "You can only read: any change is refused, so say in your reply what you would change instead.",
  ].join(" ");
}

function helperTools(host: ToolHost, config: ProviderConfig, codeFolder?: string): ToolHost {
  const allowed = codingSelection(config.allowedTools, codeFolder);
  const chosen = allowed ? restrictTools(host, allowed) : host;
  return config.lazyTools ? onDemandTools(chosen, new Set()) : chosen;
}

const first = (text: string, max = 40) => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

export function helperRunnerFor(
  ctx: HelperContext,
  deps: HelperDeps = { makeProvider: createProvider, stream: startStream },
): HelperRunner {
  return async (task, signal): Promise<HelperResult> => {
    const { settings: s } = ctx;
    const mode = helperMode(ctx.mode);
    // The helper model from Settings when one is set and can be built, else the chat's own.
    const picked = pickHelperModel(s);
    const helper = picked ? helperProvider(s, deps.makeProvider) : null;
    const usable = picked && helper ? picked : null;
    const config = usable?.config ?? ctx.config;
    const model = usable?.model ?? ctx.model;
    const withTools = toolsEnabled(config, model);
    // Stopped before anything was made: no chat file is left behind.
    if (signal?.aborted)
      return { ok: false, text: "The helper was stopped before it started.", chat: null };
    // The folders this chat's tools may use are read from its file, and the helper gets the same
    // limit: the helper is a new chat file, which would otherwise be limited to nothing.
    let folders: string[] | undefined;
    // A coding chat's helper works in the same code folder.
    let codeFolder: string | undefined;
    try {
      const { fields, unknown } = (await openChatFile(ctx.parent)).chat.frontmatter;
      // The key is there but can't be read: the parent has no folders, so nor may its helper.
      if (unknown.some((e) => e.key === "code-folder"))
        throw new Error("its code-folder can't be read");
      ({ folders, codeFolder } = fields);
    } catch (e) {
      return {
        ok: false,
        chat: null,
        text: `The helper didn't start: this chat's folder limits couldn't be read (${e instanceof Error ? e.message : String(e)}).`,
      };
    }
    const dir = ctx.parent.path.includes("/") ? ctx.parent.path.replace(/\/[^/]*$/, "") : "";
    const open = await createChatFile(ctx.parent.libraryId, {
      title: `Helper: ${first(task)}`,
      firstMessage: task,
      ...(dir ? { folder: dir } : {}),
      permissionMode: mode === "unattended:plan" ? "plan" : "accept-edits",
      tags: [SUBAGENT_TAG],
      ...(folders ? { folders } : {}),
      ...(codeFolder !== undefined ? { codeFolder } : {}),
    });
    const key = keyOf(open.ref);
    // It can't ask, so it takes what the parent chat approved for internet tools.
    await shareApprovals(keyOf(ctx.parent), key).catch(() => {});
    const provider = deps.makeProvider(
      config,
      undefined,
      { categories: s.redaction ?? {} },
      { toolContext: () => ({ chatKey: key, mode }), purpose: "subagent" },
    );
    const stop = () => (deps.stop ?? stopStream)(key);
    signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, HELPER_TIMEOUT_MS);
    try {
      const agent =
        codeFolder !== undefined ? await codeContext(codeFolder) : await agentContext(s);
      // Stopped while it was being set up: stopStream has nothing to stop yet.
      if (signal?.aborted) {
        return { ok: false, text: "The helper was stopped before it started.", chat: key };
      }
      let ranOutOfSteps = false;
      const final = await deps.stream(
        key,
        open,
        { provider, providerId: config.id, model },
        {
          defaultSystemPrompt: s.defaultSystemPrompt ?? null,
          redaction: { categories: s.redaction ?? {} },
          maxToolSteps: HELPER_MAX_STEPS,
          onNotice: (notices) => {
            if (notices.some((n) => n.includes("tool steps"))) ranOutOfSteps = true;
          },
          projectContext: async () => ({
            text: [agent.text, helperNote(mode, withTools)].filter(Boolean).join("\n\n"),
            notices: agent.notices,
          }),
          // The helper's own summaries use the same model as its reply.
          helper,
          compaction: s.experimental?.compaction === true,
          ...(withTools
            ? {
                // Like the parent, a provider set to send only some tools, or to load them on
                // demand, does so for the helper too.
                tools: helperTools(gateHost(key, mode), config, codeFolder),
              }
            : {}),
        },
      );
      const reply = [...final.chat.body.messages].reverse().find((m) => m.role === "assistant");
      const status = reply?.meta?.status ?? "complete";
      const text = reply ? messageText(reply).trim() : "";
      if (ranOutOfSteps) {
        return {
          ok: false,
          text: `The helper ran out of steps (${HELPER_MAX_STEPS}) before it finished.${text ? `\n\nWhat it had so far:\n${text}` : ""}`,
          chat: key,
        };
      }
      if (!reply || status !== "complete") {
        const why =
          reply?.meta?.error ||
          (signal?.aborted
            ? "It was stopped."
            : status === "stopped"
              ? "It took too long and was stopped."
              : "It didn't finish.");
        return {
          ok: false,
          text: `The helper failed. ${why}${text ? `\n\nWhat it had so far:\n${text}` : ""}`,
          chat: key,
        };
      }
      return {
        ok: true,
        text: text || "The helper finished without writing an answer.",
        chat: key,
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    }
  };
}
