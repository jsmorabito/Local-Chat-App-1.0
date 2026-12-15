// An in-memory stand-in for the Rust side of the provider commands, for the Models list and the
// provider page tests. Fields are public so a test can arrange and check them.
import { mockIPC } from "@tauri-apps/api/mocks";
import { DEFAULT_SETTINGS, type ProviderConfig, type Settings } from "../lib/backend";
import type { HttpEvent } from "../lib/rustFetch";

export interface ProviderBackend {
  settings: Settings;
  keys: Map<string, string>;
  calls: { cmd: string; args: Record<string, unknown> }[];
  /** What a model-list request gets back. */
  modelsReply: HttpEvent[];
  /** What "Detect local models" finds. */
  detectReply: unknown[];
  nextId: number;
}

/** Fresh state, with the mocked IPC installed (tests clear it in afterEach with clearMocks). */
export function installProviderBackend(): ProviderBackend {
  const be: ProviderBackend = {
    settings: { ...DEFAULT_SETTINGS, providers: [] },
    keys: new Map(),
    calls: [],
    modelsReply: [],
    detectReply: [],
    nextId: 2,
  };
  mockIPC((cmd, raw) => {
    const a = (raw ?? {}) as Record<string, unknown>;
    be.calls.push({ cmd, args: a });
    const input = a.input as {
      label: string;
      preset: string;
      baseUrl: string | null;
      defaultModel: string | null;
      useTools?: boolean | null;
      allowedTools?: string[] | null;
      lazyTools?: boolean | null;
    };
    const toConfig = (id: string): ProviderConfig => ({
      id,
      label: input.label,
      preset: input.preset,
      ...(input.baseUrl ? { baseUrl: input.baseUrl } : {}),
      ...(input.defaultModel ? { defaultModel: input.defaultModel } : {}),
      ...(typeof input.useTools === "boolean" ? { useTools: input.useTools } : {}),
      ...(input.allowedTools ? { allowedTools: input.allowedTools } : {}),
      ...(input.lazyTools === true ? { lazyTools: true } : {}),
    });
    switch (cmd) {
      case "claude_code_status":
        return { path: "/Users/me/.nvm/bin/claude", version: "2.1.328 (Claude Code)" };
      case "list_tools":
        return [
          { name: "read_note", description: "Read a note", inputSchema: {}, kind: "read" },
          { name: "mcp__Task_App__add_task", description: "Add", inputSchema: {}, kind: "write" },
          {
            name: "mcp__Task_App__list_tasks",
            description: "List",
            inputSchema: {},
            kind: "read",
          },
        ];
      case "detect_local_servers":
        return be.detectReply;
      case "has_api_key":
        return be.keys.has(a.name as string);
      case "set_api_key":
        be.keys.set(a.name as string, a.value as string);
        return null;
      case "delete_api_key":
        be.keys.delete(a.name as string);
        return null;
      case "add_provider":
        if (input.preset === "generic" && !input.baseUrl)
          throw "An OpenAI-compatible provider needs a base URL";
        be.settings = {
          ...be.settings,
          providers: [...be.settings.providers, toConfig(`p-${be.nextId++}`)],
        };
        return be.settings;
      case "update_provider": {
        const id = a.id as string;
        const old = be.settings.providers.find((p) => p.id === id)!;
        const cleared =
          (old.baseUrl ?? "") !== (input.baseUrl ?? "") && be.keys.has(`provider.${id}`);
        if ((old.baseUrl ?? "") !== (input.baseUrl ?? "")) be.keys.delete(`provider.${id}`);
        be.settings = {
          ...be.settings,
          providers: be.settings.providers.map((p) => (p.id === id ? toConfig(id) : p)),
        };
        return { settings: be.settings, keyCleared: cleared };
      }
      case "remove_provider":
        be.settings = {
          ...be.settings,
          providers: be.settings.providers.filter((p) => p.id !== a.id),
        };
        be.keys.delete(`provider.${a.id as string}`);
        return be.settings;
      case "provider_request": {
        const channel = a.onEvent as { onmessage: (e: HttpEvent) => void };
        setTimeout(() => be.modelsReply.forEach((e) => channel.onmessage(e)), 0);
        return null;
      }
      default:
        throw new Error(`unexpected ${cmd}`);
    }
  });
  return be;
}
