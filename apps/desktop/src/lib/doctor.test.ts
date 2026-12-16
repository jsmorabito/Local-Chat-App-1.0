// The setup checks: what each finding says, that a healthy setup is quiet, and that the report
// and the connection test leave out what they should.
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type McpServer } from "./backend";
import { checkLines, reportText, testConnections, type Inputs } from "./doctor";

const lib = { id: "L1", label: "Notes", path: "/Users/sam/Secret Plans", role: "chats" as const };
const model = { id: "p1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" };

function inputs(over: Partial<Inputs> = {}, settings: Partial<Inputs["settings"]> = {}): Inputs {
  return {
    settings: { ...DEFAULT_SETTINGS, libraries: [lib], providers: [model], ...settings },
    probe: {
      appVersion: "1.2.3",
      os: "macOS 15.2",
      libraries: [{ id: "L1", exists: true, isDir: true, readable: true, writable: true }],
      usageLogBytes: 0,
    },
    keys: { p1: true },
    storage: { backend: "keychain", warning: null },
    mcp: [],
    claudeCode: { path: null, version: null },
    docker: null,
    agentFiles: [],
    schedules: null,
    ...over,
  };
}

const find = (lines: ReturnType<typeof checkLines>, id: string) => lines.find((l) => l.id === id);

describe("checkLines", () => {
  it("says nothing is wrong when the setup is fine", () => {
    const lines = checkLines(inputs({}, { agentLibrary: "L1" } as never));
    expect(lines.filter((l) => l.level === "problem")).toEqual([]);
    expect(find(lines, "library-L1")?.level).toBe("ok");
    expect(find(lines, "model-p1")?.level).toBe("ok");
  });

  it("reports a missing, unreadable or read-only library", () => {
    const probe = (p: object) =>
      inputs({ probe: { ...inputs().probe, libraries: [{ id: "L1", ...p } as never] } });
    const base = { exists: true, isDir: true, readable: true, writable: true };
    expect(find(checkLines(probe({ ...base, exists: false })), "library-L1")?.level).toBe(
      "problem",
    );
    expect(find(checkLines(probe({ ...base, readable: false })), "library-L1")?.level).toBe(
      "problem",
    );
    expect(find(checkLines(probe({ ...base, isDir: false })), "library-L1")?.detail).toContain(
      "file",
    );
    expect(find(checkLines(probe({ ...base, writable: false })), "library-L1")?.level).toBe(
      "attention",
    );
    expect(checkLines(inputs({}, { libraries: [] }))[0]).toMatchObject({
      id: "libraries",
      level: "problem",
    });
  });

  it("points at the page where each problem is fixed", () => {
    const lines = checkLines(inputs({ keys: { p1: false } }));
    expect(find(lines, "model-p1")).toMatchObject({
      level: "problem",
      detail: "No API key is stored. Add one.",
      section: "providers",
      item: "p1",
    });
  });

  it("doesn't ask local models for a key, and notices a missing default model", () => {
    const local = { id: "p2", label: "Local", preset: "ollama" };
    const lines = checkLines(inputs({ keys: {} }, { providers: [local] }));
    expect(find(lines, "model-p2")).toMatchObject({
      level: "attention",
      detail: "No default model is chosen.",
    });
  });

  it("checks Claude Code, and a helper or reviewer whose model was removed", () => {
    const cc = { id: "c", label: "Claude Code", preset: "claude-code" };
    expect(find(checkLines(inputs({}, { providers: [cc] })), "model-c")?.level).toBe("problem");
    expect(
      find(
        checkLines(
          inputs({ claudeCode: { path: "/bin/claude", version: "1" } }, { providers: [cc] }),
        ),
        "model-c",
      )?.level,
    ).toBe("ok");
    const gone = checkLines(
      inputs({}, { helperModel: { providerId: "zzz", model: "m" } } as never),
    );
    expect(find(gone, "gone-Helper model")?.level).toBe("problem");
  });

  it("looks at the agent folder's files against their limits", () => {
    const folder = { agentLibrary: "L1" } as never;
    const none = checkLines(
      inputs({ agentFiles: [{ name: "AGENTS.md", found: false, chars: 0 }] }, folder),
    );
    expect(find(none, "agent-file")?.level).toBe("attention");
    const long = checkLines(
      inputs(
        {
          agentFiles: [
            { name: "AGENTS.md", found: true, chars: 20000 },
            { name: "Memory/MEMORY.md", found: true, chars: 9000 },
            { name: "Persona.md", found: true, chars: 5000 },
          ],
        },
        folder,
      ),
    );
    expect(find(long, "agent-file")?.detail).toContain("only the start");
    expect(find(long, "memory-Memory/MEMORY.md")?.level).toBe("attention");
    expect(find(long, "persona")?.level).toBe("attention");
    expect(find(checkLines(inputs()), "agent")?.level).toBe("attention");
  });

  it("reports integrations that failed or need signing in", () => {
    const server = (id: string, status: object): McpServer =>
      ({ id, name: id, command: "", args: [], envNames: [], enabled: true, status }) as never;
    const lines = checkLines(
      inputs({
        mcp: [
          server("a", { state: "failed", error: "spawn ENOENT", tools: [] }),
          server("b", { state: "connected", needsAuth: true, tools: [] }),
        ],
      }),
    );
    expect(find(lines, "mcp-a")?.detail).toContain("spawn ENOENT");
    expect(find(lines, "mcp-b")?.level).toBe("attention");
    expect(find(lines, "mcp")).toBeUndefined();
  });

  it("checks Docker only for a search on this computer", () => {
    const tools = {
      ...DEFAULT_SETTINGS.tools,
      webSearch: true,
      searxngUrl: "http://127.0.0.1:8080",
    };
    const docker = { docker: "not-running", container: "none", canLaunch: true } as const;
    expect(find(checkLines(inputs({ docker }, { tools })), "search")?.level).toBe("attention");
    const remote = { ...tools, searxngUrl: "https://search.example.org" };
    expect(find(checkLines(inputs({ docker }, { tools: remote })), "search")).toBeUndefined();
  });

  it("says schedule files won't run while scheduled tasks are off, and not when on", () => {
    const files = [{ path: "a.md", readable: true }];
    const off = find(checkLines(inputs({ schedules: files })), "schedules");
    expect(off?.level).toBe("attention");
    expect(off?.detail).toContain("scheduled tasks are off");
    const base = inputs();
    const on = find(
      checkLines(
        inputs({
          schedules: files,
          settings: {
            ...base.settings,
            experimental: { ...base.settings.experimental, schedules: true },
          },
        }),
      ),
      "schedules",
    );
    expect(on?.level).toBe("ok");
  });

  it("reports schedules that can't run and a usage log near its limit", () => {
    const lines = checkLines(
      inputs({
        schedules: [{ path: "a.md", readable: false }],
        probe: { ...inputs().probe, usageLogBytes: 9_000_000 },
      }),
    );
    expect(find(lines, "schedules")?.level).toBe("attention");
    expect(find(lines, "usage")?.level).toBe("attention");
  });
});

describe("what is said when something can't be told", () => {
  it("says so when the key storage couldn't be asked, instead of 'no key'", () => {
    const lines = checkLines(inputs({ keys: { p1: null } }));
    expect(find(lines, "model-p1")).toMatchObject({ level: "attention" });
    expect(find(lines, "model-p1")?.detail).toContain("Couldn't check");
  });

  it("says when the agent folder you chose was removed", () => {
    const lines = checkLines(inputs({}, { agentLibrary: "gone" } as never));
    expect(find(lines, "agent")?.detail).toContain("was removed");
  });
});

describe("the report", () => {
  it("leaves out an integration's own error, which can name a path or an address", () => {
    const server = {
      id: "a",
      name: "Files",
      command: "",
      args: [],
      envNames: [],
      enabled: true,
      status: { state: "failed", error: "spawn /Users/sam/Secret Plans/tool ENOENT", tools: [] },
    } as never;
    const i = inputs({ mcp: [server] });
    const lines = checkLines(i);
    // On screen, the error helps; in the report it is left out.
    expect(find(lines, "mcp-a")?.detail).toContain("spawn /Users/sam");
    const text = reportText(lines, i.probe, i.settings);
    expect(text).toContain("[Problem] Integration “Files”: It didn't start.");
    expect(text).not.toContain("Secret Plans");
  });

  it("has versions and lines, and none of the paths, addresses or keys", () => {
    const i = inputs(
      { keys: { p1: false } },
      {
        providers: [{ ...model, baseUrl: "https://secret.example.com/v1" }],
      },
    );
    const text = reportText(checkLines(i), i.probe, i.settings);
    expect(text).toContain("Interfacer 1.2.3 on macOS 15.2");
    expect(text).toContain("Model types: openai");
    expect(text).toContain("[Problem] Model “Work”");
    expect(text).not.toContain("Secret Plans");
    expect(text).not.toContain("secret.example.com");
    expect(text).not.toContain("/Users/");
  });
});

describe("testConnections", () => {
  const provider = (list: () => Promise<unknown>) => ({ listModels: list }) as never;
  const settings = {
    providers: [
      model,
      { ...model, id: "p2", label: "Other" },
      { id: "c", label: "CC", preset: "claude-code" },
    ],
  };

  it("asks each provider once, skips Claude Code, and says how each answered", async () => {
    const asked: string[] = [];
    const lines = await testConnections(settings, ((p: { id: string }) => {
      asked.push(p.id);
      return provider(async () => {
        if (p.id === "p2") throw Object.assign(new Error("401"), { kind: "auth" });
        return [];
      });
    }) as never);
    expect(asked.sort()).toEqual(["p1", "p2"]);
    expect(lines.find((l) => l.id === "reach-p1")?.level).toBe("ok");
    expect(lines.find((l) => l.id === "reach-p2")).toMatchObject({
      level: "problem",
      detail: "It refused the key. Check the key.",
    });
  });

  it("says what each kind of error means, not one message for all", async () => {
    const say = async (kind: string) =>
      (
        await testConnections({ providers: [model] }, (() =>
          provider(async () => {
            throw Object.assign(new Error("x"), { kind });
          })) as never)
      )[0]!.detail;
    expect(await say("rate_limit")).toContain("limiting requests");
    expect(await say("server")).toContain("its side");
    expect(await say("not_found")).toContain("no such address");
    expect(await say("network")).toContain("Couldn't connect");
    expect(await say("weird")).toContain("answered with an error");
  });

  it("reports a provider that can't be reached or doesn't answer in time", async () => {
    const down = await testConnections({ providers: [model] }, (() =>
      provider(async () => {
        throw Object.assign(new Error("offline"), { kind: "network" });
      })) as never);
    expect(down[0]!.detail).toContain("Couldn't connect");
    const slow = await testConnections(
      { providers: [model] },
      (() =>
        ({
          listModels: ({ signal }: { signal: AbortSignal }) =>
            new Promise((_, reject) =>
              signal.addEventListener("abort", () => reject(new Error("aborted"))),
            ),
        }) as never) as never,
      10,
    );
    expect(slow[0]!.detail).toContain("in time");
  });
});
