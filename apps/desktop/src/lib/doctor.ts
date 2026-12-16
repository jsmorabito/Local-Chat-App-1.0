// "Check setup" (docs/decisions.md): looks over the setup and says what needs attention. The
// checks are plain functions of data the app already has, so they make no request and change
// nothing. Testing a model's connection is separate and runs only when asked.
import {
  claudeCodeStatus,
  doctorProbe,
  getSettings,
  hasApiKey,
  listMcpServers,
  listScheduleFiles,
  chatLibraries,
  providerKeyName,
  readReferenceFile,
  searxngDockerStatus,
  secretStorageStatus,
  type ClaudeCodeStatus,
  type DockerStatus,
  type DoctorProbe,
  type McpServer,
  type ProviderConfig,
  type Settings,
  type StorageStatus,
} from "./backend";
import {
  AGENT_FILE,
  AGENT_FILE_LIMIT,
  MEMORY_FILE_LIMIT,
  PERSONA_FILE,
  PERSONA_LIMIT,
  agentLibrary,
} from "./agentFolder";
import { createProvider } from "./providerFactory";
import { parseCron, parseSchedule } from "./schedules";

export type Level = "ok" | "attention" | "problem";

export interface Line {
  id: string;
  title: string;
  level: Level;
  /** One plain sentence: what was found, and what to do. */
  detail: string;
  /** What the copied report says instead, when `detail` has text from elsewhere (a path, an address). */
  reportDetail?: string;
  /** The Settings page where it is fixed. */
  section?: string;
  item?: string;
}

/** A file in the agent folder: whether it was found, and how long it is. */
export interface FileFacts {
  name: string;
  found: boolean;
  chars: number;
}

/** Everything the checks look at. */
export interface Inputs {
  settings: Settings & { agentLibrary?: unknown };
  probe: DoctorProbe;
  /** Whether a key is stored, by provider id; null when the storage couldn't be asked. */
  keys: Record<string, boolean | null>;
  storage: StorageStatus;
  mcp: McpServer[];
  claudeCode: ClaudeCodeStatus;
  /** Only looked at when search is on and points at this computer. */
  docker: DockerStatus | null;
  agentFiles: FileFacts[];
  /** The agent folder's schedule files; null when there is no agent folder. */
  schedules: { path: string; readable: boolean }[] | null;
}

/** Providers that run on this computer or through a program, so they have no key to store. */
const KEYLESS = new Set(["lmstudio", "ollama", "gpt4all", "claude-code", "generic"]);

const line = (
  id: string,
  title: string,
  level: Level,
  detail: string,
  section?: string,
  item?: string,
): Line => ({
  id,
  title,
  level,
  detail,
  ...(section ? { section } : {}),
  ...(item ? { item } : {}),
});

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function checkLines(i: Inputs): Line[] {
  const out: Line[] = [];
  const s = i.settings;

  // Libraries.
  if (s.libraries.length === 0) {
    out.push(
      line(
        "libraries",
        "Libraries",
        "problem",
        "No folder is set up, so chats have nowhere to be saved. Add one.",
        "libraries",
      ),
    );
  } else {
    for (const lib of s.libraries) {
      const p = i.probe.libraries.find((x) => x.id === lib.id);
      const id = `library-${lib.id}`;
      const title = `Library “${lib.label}”`;
      if (!p || !p.exists)
        out.push(
          line(
            id,
            title,
            "problem",
            "The folder isn't there any more. Choose it again or remove it.",
            "libraries",
          ),
        );
      else if (!p.isDir)
        out.push(line(id, title, "problem", "It is a file, not a folder.", "libraries"));
      else if (!p.readable)
        out.push(
          line(
            id,
            title,
            "problem",
            "Interfacer isn't allowed to read this folder. Check its permissions.",
            "libraries",
          ),
        );
      else if (!p.writable)
        out.push(
          line(
            id,
            title,
            "attention",
            "The folder is read-only, so nothing can be saved in it.",
            "libraries",
          ),
        );
      else out.push(line(id, title, "ok", "Found, and Interfacer can use it.", "libraries"));
    }
    if (chatLibraries(s.libraries).length === 0)
      out.push(
        line(
          "chat-folder",
          "Chat folder",
          "attention",
          "No library is set to hold chats.",
          "libraries",
        ),
      );
  }

  // The agent folder.
  const agent = agentLibrary(s);
  if (!agent && typeof s.agentLibrary === "string" && s.agentLibrary) {
    out.push(
      line(
        "agent",
        "Agent folder",
        "attention",
        "The agent folder you chose was removed, so memory, skills and schedules are off. Choose another.",
        "libraries",
      ),
    );
  } else if (!agent) {
    out.push(
      line(
        "agent",
        "Agent folder",
        "attention",
        "None chosen. Without one, nothing is remembered between chats and there are no skills or schedules.",
        "libraries",
      ),
    );
  } else {
    const file = (name: string) => i.agentFiles.find((f) => f.name === name);
    const instructions = file(AGENT_FILE);
    if (!instructions?.found)
      out.push(
        line(
          "agent-file",
          AGENT_FILE,
          "attention",
          `No ${AGENT_FILE} yet. Add one to give the models standing instructions.`,
          "libraries",
        ),
      );
    else if (instructions.chars > AGENT_FILE_LIMIT)
      out.push(
        line(
          "agent-file",
          AGENT_FILE,
          "attention",
          `It is longer than ${AGENT_FILE_LIMIT.toLocaleString()} characters, so only the start is sent.`,
          "libraries",
        ),
      );
    else
      out.push(
        line(
          "agent-file",
          AGENT_FILE,
          "ok",
          "Found, and short enough to be sent whole.",
          "libraries",
        ),
      );
    for (const f of i.agentFiles.filter((x) => x.name.startsWith("Memory/")))
      if (f.found && f.chars > MEMORY_FILE_LIMIT)
        out.push(
          line(
            `memory-${f.name}`,
            f.name,
            "attention",
            `It is longer than ${MEMORY_FILE_LIMIT.toLocaleString()} characters, so only the start is sent.`,
            "libraries",
          ),
        );
    const persona = file(PERSONA_FILE);
    if (persona?.found && persona.chars > PERSONA_LIMIT)
      out.push(
        line(
          "persona",
          PERSONA_FILE,
          "attention",
          `It is longer than ${PERSONA_LIMIT.toLocaleString()} characters, so only the start is sent.`,
          "libraries",
        ),
      );
  }

  // Models and keys.
  const providers: ProviderConfig[] = s.providers;
  if (providers.length === 0)
    out.push(
      line(
        "models",
        "Models",
        "problem",
        "No model is set up, so there is nothing to answer. Add one.",
        "providers",
      ),
    );
  for (const p of providers) {
    const title = `Model “${p.label}”`;
    if (p.preset === "claude-code") {
      out.push(
        i.claudeCode.path
          ? line(`model-${p.id}`, title, "ok", "Claude Code is installed.", "providers", p.id)
          : line(
              `model-${p.id}`,
              title,
              "problem",
              "Claude Code isn't installed, or Interfacer can't find it.",
              "providers",
              p.id,
            ),
      );
    } else if (!KEYLESS.has(p.preset) && i.keys[p.id] === null) {
      out.push(
        line(
          `model-${p.id}`,
          title,
          "attention",
          "Couldn't check whether a key is stored. Is the key storage locked?",
          "providers",
          p.id,
        ),
      );
    } else if (!KEYLESS.has(p.preset) && !i.keys[p.id]) {
      out.push(
        line(
          `model-${p.id}`,
          title,
          "problem",
          "No API key is stored. Add one.",
          "providers",
          p.id,
        ),
      );
    } else if (!p.defaultModel) {
      out.push(
        line(`model-${p.id}`, title, "attention", "No default model is chosen.", "providers", p.id),
      );
    } else out.push(line(`model-${p.id}`, title, "ok", "Set up.", "providers", p.id));
  }
  const names: [string, string | undefined][] = [
    ["Helper model", s.helperModel?.providerId],
    ["Auto mode reviewer", s.reviewer?.providerId],
  ];
  for (const [what, id] of names)
    if (id && !providers.some((p) => p.id === id))
      out.push(
        line(
          `gone-${what}`,
          what,
          "problem",
          "It uses a model that was removed. Choose another.",
          what === "Helper model" ? "providers" : "permissions",
        ),
      );

  // Key storage.
  if (i.storage.backend === "memory" || i.storage.warning)
    out.push(
      line(
        "storage",
        "Key storage",
        "attention",
        i.storage.warning ?? "Keys are only kept until you quit.",
        "providers",
      ),
    );
  else
    out.push(
      line(
        "storage",
        "Key storage",
        "ok",
        i.storage.backend === "file"
          ? "Keys are kept in a file (a development build)."
          : "Keys are kept in the system's secure storage.",
        "providers",
      ),
    );

  // Integrations.
  const failed = i.mcp.filter((m) => m.enabled && m.status?.state === "failed");
  const needsSignIn = i.mcp.filter((m) => m.enabled && m.status?.needsAuth);
  for (const m of failed)
    out.push({
      ...line(
        `mcp-${m.id}`,
        `Integration “${m.name}”`,
        "problem",
        m.status?.error ? `It didn't start: ${m.status.error}` : "It didn't start.",
        "integrations",
        m.id,
      ),
      // The server's own error often names a command path or an address.
      reportDetail: "It didn't start.",
    });
  for (const m of needsSignIn.filter((m) => !failed.includes(m)))
    out.push(
      line(
        `mcp-${m.id}`,
        `Integration “${m.name}”`,
        "attention",
        "It needs you to sign in again.",
        "integrations",
        m.id,
      ),
    );
  if (i.mcp.length > 0 && failed.length === 0 && needsSignIn.length === 0)
    out.push(
      line(
        "mcp",
        "Integrations",
        "ok",
        `${plural(i.mcp.length, "server")} set up, none failing.`,
        "integrations",
      ),
    );

  // Search.
  if (
    s.tools.webSearch &&
    /^https?:\/\/(127\.0\.0\.1|localhost)([:/]|$)/i.test(s.tools.searxngUrl) &&
    i.docker
  ) {
    if (i.docker.docker === "missing")
      out.push(
        line(
          "search",
          "Web search",
          "problem",
          "It uses SearXNG on this computer, and Docker isn't installed.",
          "integrations",
          "web-search",
        ),
      );
    else if (i.docker.docker === "not-running" || i.docker.container === "stopped")
      out.push(
        line(
          "search",
          "Web search",
          "attention",
          "It uses SearXNG on this computer, which isn't running. Start Docker and the container.",
          "integrations",
          "web-search",
        ),
      );
    else
      out.push(
        line("search", "Web search", "ok", "SearXNG is running.", "integrations", "web-search"),
      );
  }

  // Schedules.
  if (i.schedules) {
    const bad = i.schedules.filter((f) => !f.readable);
    if (bad.length > 0)
      out.push(
        line(
          "schedules",
          "Schedules",
          "attention",
          `${plural(bad.length, "schedule file")} can't be read or has no time set, so it never runs.`,
          "schedules",
        ),
      );
    else if (i.schedules.length > 0 && !i.settings.experimental?.schedules)
      out.push(
        line(
          "schedules",
          "Schedules",
          "attention",
          `${plural(i.schedules.length, "schedule")} found, but scheduled tasks are off, so none run.`,
          "general",
          "experiment-schedules",
        ),
      );
    else if (i.schedules.length > 0)
      out.push(
        line(
          "schedules",
          "Schedules",
          "ok",
          `${plural(i.schedules.length, "schedule")}, all readable.`,
        ),
      );
  }

  // The usage log.
  if (i.probe.usageLogBytes > 8 * 1024 * 1024)
    out.push(
      line(
        "usage",
        "Usage log",
        "attention",
        "It is close to its size limit and will drop its oldest lines. Clear it on the Usage page if you don't need it.",
        "usage",
      ),
    );
  return out;
}

const LABEL: Record<Level, string> = { ok: "OK", attention: "Needs attention", problem: "Problem" };

/**
 * The list as plain text for a bug report. It names libraries by label and models by label, and
 * leaves out paths, addresses, keys, chat titles and file names.
 */
export function reportText(
  lines: Line[],
  probe: DoctorProbe,
  settings: Pick<Settings, "providers">,
): string {
  const types = [...new Set(settings.providers.map((p) => p.preset))].sort().join(", ") || "none";
  return [
    `Interfacer ${probe.appVersion} on ${probe.os}`,
    `Model types: ${types}`,
    "",
    ...lines.map((l) => `[${LABEL[l.level]}] ${l.title}: ${l.reportDetail ?? l.detail}`),
  ].join("\n");
}

/** Gathers what the checks look at. A source that fails is left out, never fatal. */
export async function gather(): Promise<Inputs> {
  const { settings } = await getSettings();
  const s = settings as Inputs["settings"];
  const agent = agentLibrary(s);
  const keys: Record<string, boolean | null> = {};
  await Promise.all(
    s.providers.map(async (p) => {
      keys[p.id] = await hasApiKey(providerKeyName(p.id)).catch(() => null);
    }),
  );
  const facts = async (name: string): Promise<FileFacts> => {
    if (!agent) return { name, found: false, chars: 0 };
    try {
      const { text } = await readReferenceFile(agent.id, name);
      return { name, found: true, chars: text.length };
    } catch {
      return { name, found: false, chars: 0 };
    }
  };
  const local = /^https?:\/\/(127\.0\.0\.1|localhost)([:/]|$)/i.test(s.tools.searxngUrl);
  const [probe, storage, mcp, claudeCode, agentFiles, docker, scheduleFiles] = await Promise.all([
    doctorProbe(),
    secretStorageStatus().catch((): StorageStatus => ({
      backend: "memory",
      warning: "Couldn't read the key storage.",
    })),
    listMcpServers().catch(() => []),
    claudeCodeStatus().catch((): ClaudeCodeStatus => ({ path: null, version: null })),
    Promise.all([AGENT_FILE, "Memory/MEMORY.md", "Memory/USER.md", PERSONA_FILE].map(facts)),
    s.tools.webSearch && local ? searxngDockerStatus().catch(() => null) : Promise.resolve(null),
    agent ? listScheduleFiles(agent.id).catch(() => null) : Promise.resolve(null),
  ]);
  return {
    settings: s,
    probe,
    keys,
    storage,
    mcp,
    claudeCode,
    docker,
    agentFiles,
    schedules: scheduleFiles
      ? scheduleFiles.map((f) => {
          const sched = parseSchedule(f.path, f.text);
          return { path: f.path, readable: parseCron(sched.cron) !== null };
        })
      : null,
  };
}

/** What each kind of error from a provider means for the person fixing it. */
const REACH: Record<string, string> = {
  auth: "It refused the key. Check the key.",
  rate_limit: "It is limiting requests right now. Try again in a minute.",
  network: "Couldn't connect. Check the address and your internet connection.",
  timeout: "It didn't answer in time.",
  server: "The provider had an error on its side. Try again later.",
  not_found: "It has no such address. Check the address in the model's settings.",
  unsupported: "It doesn't offer a model list, but it may still work for chats.",
};

/** How one provider answered a request for its model list. */
export type Reach = "reached" | "refused" | "unreachable";

/**
 * Asks each provider for its model list, one request each, only when the user asks. This sends
 * a provider the key it already holds and nothing else.
 */
export async function testConnections(
  settings: Pick<Settings, "providers">,
  make: typeof createProvider = createProvider,
  timeoutMs = 10_000,
): Promise<Line[]> {
  return Promise.all(
    settings.providers
      .filter((p) => p.preset !== "claude-code")
      .map(async (p): Promise<Line> => {
        const title = `Connection to “${p.label}”`;
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), timeoutMs);
        try {
          await make(p).listModels({ signal: ctl.signal });
          return line(`reach-${p.id}`, title, "ok", "Reached, and it answered.", "providers", p.id);
        } catch (e) {
          const kind = (e as { kind?: string }).kind;
          const detail = ctl.signal.aborted
            ? "It didn't answer in time."
            : (REACH[kind ?? ""] ??
              "It answered with an error. Check the address and the model server.");
          return line(
            `reach-${p.id}`,
            title,
            kind === "auth" ? "problem" : "attention",
            detail,
            "providers",
            p.id,
          );
        } finally {
          clearTimeout(timer);
        }
      }),
  );
}
