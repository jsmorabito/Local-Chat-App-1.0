// Test helper: the connector commands of the Rust side (list, add, edit, remove, reconnect, sign
// in, the macOS calendar permission) in memory behind mocked IPC. Like the real backend, a server
// added without `enabled` is on, and secrets stay out of the list.
import { mockIPC } from "@tauri-apps/api/mocks";
import type { McpServer } from "../lib/backend";

export interface FakeMcp {
  servers: McpServer[];
  calls: { cmd: string; args: Record<string, unknown> }[];
  secrets: Record<string, { env: Record<string, string>; headers: Record<string, string> }>;
  /** A server reached by URL asks you to sign in before it connects (like Linear, the Task App). */
  needsSignIn: boolean;
  /** What macOS says when asked to let Local Chat read the calendars. */
  calendarAnswer: string;
  /** Where macOS says calendar access stands, as the settings screen reads it. */
  calendarStatus: string;
  /** The commands run so far, in order. */
  order(): string[];
}

export function fakeMcp(): FakeMcp {
  let next = 1;
  const state: FakeMcp = {
    servers: [],
    calls: [],
    secrets: {},
    needsSignIn: false,
    calendarAnswer: "full-access",
    calendarStatus: "full-access",
    order: () => state.calls.map((c) => c.cmd),
  };
  const view = () => structuredClone(state.servers);
  mockIPC((cmd, raw) => {
    const a = (raw ?? {}) as Record<string, unknown>;
    state.calls.push({ cmd, args: a });
    const input = a.input as {
      name: string;
      command: string;
      args: string[];
      env: Record<string, string> | null;
      url: string | null;
      headers: Record<string, string> | null;
      enabled: boolean;
    };
    const toServer = (id: string, old?: McpServer): McpServer => {
      const on = input.enabled ?? true;
      const s = state.secrets[id] ?? { env: {}, headers: {} };
      if (input.env) s.env = input.env;
      if (input.headers) s.headers = input.headers;
      state.secrets[id] = s;
      return {
        id,
        name: input.name,
        command: input.command,
        args: input.args,
        envNames: input.env ? Object.keys(input.env) : (old?.envNames ?? []),
        ...(input.url ? { url: input.url } : {}),
        headerNames: Object.keys(s.headers),
        enabled: on,
        status:
          state.needsSignIn && input.url
            ? { id, name: input.name, state: "failed", needsAuth: true, tools: [] }
            : on
              ? {
                  id,
                  name: input.name,
                  state: "connected",
                  tools: [
                    {
                      tool: "search",
                      name: `mcp__${input.name}__search`,
                      description: "",
                      enabled: true,
                      trusted: false,
                    },
                  ],
                }
              : { id, name: input.name, state: "disabled", tools: [] },
      };
    };
    switch (cmd) {
      case "list_mcp_servers":
        return view();
      case "add_mcp_server": {
        if (!input.command && !input.url)
          throw "Give the command that starts the server (for example npx), or its URL";
        state.servers.push(toServer(`m-${next++}`));
        return view();
      }
      case "update_mcp_server": {
        const i = state.servers.findIndex((s) => s.id === a.id);
        state.servers[i] = toServer(a.id as string, state.servers[i]);
        return view();
      }
      case "remove_mcp_server":
        state.servers = state.servers.filter((s) => s.id !== a.id);
        delete state.secrets[a.id as string];
        return view();
      case "reconnect_mcp_server":
        return view();
      case "request_calendar_access":
        // Asking is what lets the answer change.
        state.calendarStatus = state.calendarAnswer;
        return state.calendarAnswer;
      case "calendar_access_status":
        return state.calendarStatus;
      case "open_calendar_privacy_settings":
        return null;
      case "sign_in_mcp_server": {
        state.needsSignIn = false;
        const s = state.servers.find((x) => x.id === a.id)!;
        s.status = {
          id: s.id,
          name: s.name,
          state: "connected",
          tools: [
            {
              tool: "list_projects",
              name: "mcp__Task_App__list_projects",
              description: "",
              enabled: true,
              trusted: false,
            },
          ],
        };
        return view();
      }
      case "set_mcp_tool": {
        const s = state.servers.find((x) => x.id === a.serverId)!;
        const t = s.status!.tools.find((x) => x.tool === a.tool)!;
        if (a.enabled != null) t.enabled = a.enabled as boolean;
        if (a.trusted != null) t.trusted = a.trusted as boolean;
        return view();
      }
      case "service_icon":
        return null;
      default:
        throw new Error(`unexpected ${cmd}`);
    }
  });
  return state;
}
