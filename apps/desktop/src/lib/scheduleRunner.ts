// Runs one scheduled task: makes a chat in the agent folder with the schedule's prompt, streams the
// reply with the tools of an unattended run, and reports how it went. Nobody is there to approve
// anything, so the gate refuses whatever would ask (docs/decisions.md, "Scheduled tasks").
import {
  chatLibraries,
  getSettings,
  listScheduleFiles,
  onScheduleTick,
  writeScheduleFile,
  type Settings,
} from "./backend";
import { agentContext, agentLibrary, reportsFolder } from "./agentFolder";
import { createChatFile, keyOf } from "./chats";
import { createProvider } from "./providerFactory";
import { createScope } from "./scope";
import { initialPick } from "./replyTarget";
import { Scheduler, type RunResult } from "./scheduler";
import type { Schedule } from "./schedules";
import { gateHost } from "./gateHost";
import { helperProvider, pickHelperModel } from "./helperModel";
import { helperRunnerFor } from "./helperRunner";
import { subagentTools } from "./subagent";
import { startStream, stopStream } from "./streams";
import { toolsEnabled } from "./toolPolicy";

/** A run is stopped after this long. */
export const RUN_TIMEOUT_MS = 10 * 60 * 1000;
/** Most model and tool round trips in one run. */
export const RUN_MAX_TOOL_STEPS = 15;

const day = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const clock = (d: Date) =>
  `${String(d.getHours()).padStart(2, "0")}-${String(d.getMinutes()).padStart(2, "0")}`;

/** What the model is told about this run, added to its system prompt. */
export function unattendedNote(s: Pick<Schedule, "name" | "mode">, late: Date | null): string {
  const lines = [
    `This is a scheduled run of "${s.name}". No one is here to answer questions or approve anything, so don't ask: do the task and write the result in your reply.`,
    s.mode === "accept-edits"
      ? "You can read and write notes. Anything that needs approval (a command, a connector, a skill or memory file) is refused; say in your reply what you couldn't do."
      : "You can only read: any change is refused, so describe what you would change in your reply instead.",
  ];
  if (late)
    lines.push(
      `It was due ${late.toLocaleString()} and started late because the app was closed. Say so briefly at the start of your reply.`,
    );
  return lines.join(" ");
}

/** The parts of a run a test can swap. */
export interface RunDeps {
  makeProvider: typeof createProvider;
  stream: typeof startStream;
}

export async function runScheduled(
  schedule: Schedule,
  libraryId: string,
  late: Date | null,
  settings?: Settings,
  deps: RunDeps = { makeProvider: createProvider, stream: startStream },
): Promise<RunResult> {
  const s = settings ?? (await getSettings()).settings;
  const lib = agentLibrary(s);
  if (!lib || lib.id !== libraryId) {
    return {
      ok: false,
      chat: null,
      error: "The agent folder isn't set up in Settings › Libraries.",
    };
  }
  // The schedule's own provider, else the first provider; its own model, else that provider's default.
  const wanted = schedule.provider
    ? s.providers.find((p) => p.id === schedule.provider)
    : undefined;
  if (schedule.provider && !wanted) {
    return {
      ok: false,
      chat: null,
      error: `The provider "${schedule.provider}" named in this schedule isn't set up in Settings › Models.`,
    };
  }
  const pick = wanted
    ? { providerId: wanted.id, model: wanted.defaultModel || "" }
    : initialPick(s.providers, null, null);
  const config = pick && s.providers.find((p) => p.id === pick.providerId);
  if (!pick || !config)
    return { ok: false, chat: null, error: "No provider is set up in Settings › Models." };
  const model = (schedule.model || pick.model).trim();
  if (!model)
    return {
      ok: false,
      chat: null,
      error: `Choose a model for ${config.label} in Settings › Models.`,
    };

  const started = new Date();
  // The chat goes in your chat folder, where the sidebar and search look. A vault isn't listed
  // for chats, so it is only used (under Reports) when there is no chat folder.
  const home = chatLibraries(s.libraries)[0];
  const open = await createChatFile((home ?? lib).id, {
    title: `${schedule.name} ${day(started)} ${clock(started)}`,
    firstMessage: schedule.prompt,
    ...(home ? {} : { folder: reportsFolder(s as { agentReportsFolder?: unknown }) }),
    permissionMode: schedule.mode,
    tags: ["scheduled"],
  });
  const key = keyOf(open.ref);
  const mode = `unattended:${schedule.mode}`;
  const provider = deps.makeProvider(
    config,
    undefined,
    { categories: s.redaction ?? {} },
    { toolContext: () => ({ chatKey: key, mode }), purpose: "scheduled" },
  );
  const timer = setTimeout(() => stopStream(key), RUN_TIMEOUT_MS);
  try {
    const agent = await agentContext(s);
    const final = await deps.stream(
      key,
      open,
      { provider, providerId: config.id, model },
      {
        defaultSystemPrompt: s.defaultSystemPrompt ?? null,
        redaction: { categories: s.redaction ?? {} },
        maxToolSteps: RUN_MAX_TOOL_STEPS,
        helper: helperProvider(s, deps.makeProvider),
        compaction: s.experimental?.compaction === true,
        projectContext: async () => ({
          text: [agent.text, unattendedNote(schedule, late)].filter(Boolean).join("\n\n"),
          notices: agent.notices,
        }),
        ...(toolsEnabled(config, model)
          ? {
              tools: s.experimental?.subagents
                ? subagentTools(
                    gateHost(key, mode),
                    helperRunnerFor({ parent: open.ref, mode, config, model, settings: s }),
                    { helperModel: pickHelperModel(s) !== null },
                  )
                : gateHost(key, mode),
            }
          : {}),
      },
    );
    const reply = [...final.chat.body.messages].reverse().find((m) => m.role === "assistant");
    const status = reply?.meta?.status ?? "complete";
    if (!reply || status !== "complete") {
      return {
        ok: false,
        chat: key,
        error:
          reply?.meta?.error ||
          `The reply ${status === "stopped" ? "was stopped (it took too long)" : "didn't finish"}.`,
      };
    }
    return { ok: true, chat: key, error: "" };
  } catch (e) {
    return { ok: false, chat: key, error: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

/** The one scheduler of this window, reading and writing the agent folder's schedule files. */
export const scheduler = new Scheduler({
  now: () => new Date(),
  list: async () => {
    const { settings } = await getSettings();
    // Off until turned on in Settings › General › Experimental.
    if (!settings.experimental?.schedules) return null;
    const lib = agentLibrary(settings);
    return lib ? { library: lib.id, files: await listScheduleFiles(lib.id) } : null;
  },
  write: async (library, slug, text) => void (await writeScheduleFile(library, slug, text)),
  run: (schedule, library, late) => runScheduled(schedule, library, late),
});

const TICK_MS = 30 * 1000;

/** Starts checking for due schedules; returns a function that stops it. */
export function startScheduler(): () => void {
  const check = () => void scheduler.tick().catch(() => {});
  // Soon after start, so a schedule missed while the app was closed runs once, then every half
  // minute. The timer is backed by the app's own tick, which a hidden window can't slow down;
  // the scheduler ignores a tick that arrives while it is busy.
  const first = setTimeout(check, 5000);
  const timer = setInterval(check, TICK_MS);
  const scope = createScope();
  scope.keep(onScheduleTick(check));
  return () => {
    clearTimeout(first);
    clearInterval(timer);
    scope.dispose();
  };
}
