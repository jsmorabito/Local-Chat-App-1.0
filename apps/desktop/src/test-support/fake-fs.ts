// Test helper: an in-memory chat file system behind mocked IPC that enforces version tokens
// the way the Rust commands do, so tests can edit files "outside the app" between reads and
// saves and check that nothing is lost.
import { mockIPC } from "@tauri-apps/api/mocks";
import { DEFAULT_SETTINGS, type Library, type Settings } from "../lib/backend";

export function version(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return `${h.toString(16)}-${text.length}`;
}

export interface FakeFs {
  /** Resolves once something listens for `event` (components register asynchronously). */
  listening(event: string): Promise<void>;
  files: Map<string, string>;
  /** The floating canvas file of each library (a JSON Canvas file), by library id. */
  canvas: Map<string, string>;
  /** The canvas images, keyed "<library>/<path>", their bytes base64-encoded. */
  images: Map<string, string>;
  /** Run once, just before the next canvas_write is handled (simulates a concurrent edit). */
  beforeNextCanvasWrite(fn: () => void): void;
  calls: { cmd: string; args: Record<string, unknown> }[];
  /** Run once, just before the next write_chat is handled (simulates a concurrent edit). */
  beforeNextWrite(fn: () => void): void;
}

export interface FakeFsOptions {
  settings?: Partial<Settings>;
  /** What `list_projects` returns (none by default). */
  projects?: unknown;
  /** `resume_auto`: told the chat key, returns whether it had fallen back. */
  resumeAuto?: (chatKey: string) => boolean;
  /** What `list_tools` returns (default: no tools). */
  tools?: unknown[];
  /** Makes `read_chat` fail with this message for a path (say, "Permission denied"). */
  readError?: (path: string) => string | undefined;
  /** Handles commands the fake file system doesn't (provider_request, for example). */
  extra?: (cmd: string, args: Record<string, unknown>) => unknown;
}

export function fakeFs(
  libraries: Library[] = [{ id: "lib-1", label: "App Chats", path: "/x/App Chats" }],
  options: FakeFsOptions = {},
): FakeFs {
  const files = new Map<string, string>();
  const calls: FakeFs["calls"] = [];
  let hook: (() => void) | null = null;
  let canvasHook: (() => void) | null = null;
  const canvas = new Map<string, string>();
  const images = new Map<string, string>();
  const listenCount = new Map<string, number>();
  const k = (lib: unknown, path: unknown) => `${lib}/${path}`;
  mockIPC(
    (cmd, raw) => {
      const a = (raw ?? {}) as Record<string, string | boolean | null>;
      calls.push({ cmd, args: a });
      switch (cmd) {
        case "get_settings":
          return {
            settings: { ...DEFAULT_SETTINGS, libraries, ...options.settings },
            warnings: [],
          };
        case "read_chat": {
          const failure = options.readError?.(a.path as string);
          if (failure) throw new Error(failure);
          const text = files.get(k(a.library, a.path));
          if (text === undefined) throw new Error("No such file");
          return { text, modifiedMs: 1, version: version(text) };
        }
        case "write_chat": {
          if (hook) {
            const h = hook;
            hook = null;
            h();
          }
          const key = k(a.library, a.path);
          const current = files.get(key);
          if (a.expected) {
            if (current === undefined) return { status: "conflict", current: null };
            if (version(current) !== a.expected) {
              return {
                status: "conflict",
                current: { text: current, modifiedMs: 1, version: version(current) },
              };
            }
          }
          files.set(key, a.text as string);
          return { status: "written", version: version(a.text as string), modifiedMs: 2 };
        }
        case "create_chat": {
          let n = 1;
          const name = () =>
            `${a.folder ? a.folder + "/" : ""}${a.slug}${n === 1 ? "" : `-${n}`}.md`;
          while (files.has(k(a.library, name()))) n++;
          files.set(k(a.library, name()), a.text as string);
          return name();
        }
        case "rename_chat": {
          const text = files.get(k(a.library, a.path))!;
          files.delete(k(a.library, a.path));
          files.set(k(a.library, `${a.slug}.md`), text);
          return `${a.slug}.md`;
        }
        case "list_chats": {
          // Every stored file whose frontmatter says `type: Chat`, like the Rust listing.
          const chats = [];
          for (const [key, text] of files) {
            const slash = key.indexOf("/");
            const libraryId = key.slice(0, slash);
            const path = key.slice(slash + 1);
            const m = /^---\n([\s\S]*?)\n---/.exec(text);
            if (
              !m ||
              !/^type: "?Chat"?$/m.test(m[1]!) ||
              path.split("/").some((p) => p.startsWith("."))
            )
              continue;
            const library = libraries.find((l) => l.id === libraryId);
            chats.push({
              libraryId,
              libraryLabel: library?.label ?? libraryId,
              path,
              frontmatter: m[1]! + "\n",
              modifiedMs: 1,
            });
          }
          return { chats, problems: [] };
        }
        case "canvas_read": {
          const text = canvas.get(a.library as string);
          return text === undefined ? null : { text, modifiedMs: 1, version: version(text) };
        }
        case "canvas_write": {
          if (canvasHook) {
            const h = canvasHook;
            canvasHook = null;
            h();
          }
          const current = canvas.get(a.library as string);
          if (!a.expected && current !== undefined) {
            return {
              status: "conflict",
              current: { text: current, modifiedMs: 1, version: version(current) },
            };
          }
          if (a.expected) {
            if (current === undefined) return { status: "conflict", current: null };
            if (version(current) !== a.expected) {
              return {
                status: "conflict",
                current: { text: current, modifiedMs: 1, version: version(current) },
              };
            }
          }
          canvas.set(a.library as string, a.text as string);
          return { status: "written", version: version(a.text as string), modifiedMs: 2 };
        }
        case "canvas_add_image": {
          let path = `Canvas/attachments/${a.name}`;
          for (let n = 2; images.has(k(a.library, path)); n++) {
            path = `Canvas/attachments/${String(a.name).replace(/(\.\w+)$/, `-${n}$1`)}`;
          }
          images.set(k(a.library, path), a.base64 as string);
          return { path, type: "image/png", size: 8 };
        }
        case "canvas_read_image": {
          const base64 = images.get(k(a.library, a.path));
          if (base64 === undefined) throw new Error("No such file");
          return { type: "image/png", size: 8, base64 };
        }
        case "canvas_remove_image":
          images.delete(k(a.library, a.path));
          return `.trash/${a.path}`;
        case "list_tools":
          return options.tools ?? [];
        case "list_projects":
          return options.projects ?? { projects: [], projectsFolders: [], problems: [] };
        case "resume_auto":
          // Choosing Auto (task 7.4): whether the chat had fallen back.
          return options.resumeAuto?.(a.chatKey as string) ?? false;
        case "voice_main_input_focus":
          // Every main window message box reports its focus; nothing comes back.
          return null;
        case "app_icon":
          return options.extra?.(cmd, a) ?? null;
        case "search_apps":
          return options.extra?.(cmd, a) ?? [];
        default:
          if (options.extra) return options.extra(cmd, a);
          throw new Error(`unexpected ${cmd}`);
      }
    },
    { shouldMockEvents: true },
  );
  // Count completed `listen` calls (the event mock handles them before our handler sees them).
  const internals = (
    window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args?: unknown, options?: unknown) => Promise<unknown>;
      };
    }
  ).__TAURI_INTERNALS__;
  const original = internals.invoke.bind(internals);
  internals.invoke = async (cmd, args, options) => {
    const result = await original(cmd, args, options);
    if (cmd === "plugin:event|listen") {
      const event = (args as { event: string }).event;
      listenCount.set(event, (listenCount.get(event) ?? 0) + 1);
    }
    return result;
  };
  const listening = async (event: string) => {
    for (let i = 0; i < 200; i++) {
      if (listenCount.get(event)) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`nothing started listening for ${event}`);
  };
  return {
    files,
    canvas,
    images,
    calls,
    listening,
    beforeNextWrite: (fn) => (hook = fn),
    beforeNextCanvasWrite: (fn) => (canvasHook = fn),
  };
}
