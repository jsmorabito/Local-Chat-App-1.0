// A fetch for the provider adapters that goes through Rust's `provider_request` command
// (docs/decisions.md D12): Rust picks the provider's host and attaches its key, and the
// response streams back over a Tauri channel. Adapters are configured with the base URL
// `rust://<provider id>`; this fetch turns the rest of the URL into the request path.
import type { FetchLike, RequestInitLike, ResponseLike } from "@local-chat/providers";
import { Channel, invoke } from "@tauri-apps/api/core";

export type HttpEvent =
  | { type: "head"; status: number; headers: [string, string][] }
  | { type: "chunk"; data: string }
  | { type: "end" }
  | { type: "cancelled" }
  | { type: "error"; message: string };

export interface RustFetchDeps {
  invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
  /** Listens for an event from the backend; resolves to the function that stops listening. */
  listen?: (event: string, handler: (payload: unknown) => void) => Promise<() => void>;
  /** Creates the channel the backend streams events into. */
  channel: (onEvent: (e: HttpEvent) => void) => unknown;
}

const defaultDeps: RustFetchDeps = {
  invoke: (cmd, args) => invoke(cmd, args),
  channel: (onEvent) => new Channel<HttpEvent>(onEvent),
};

export function rustBaseUrl(providerId: string): string {
  return `rust://${providerId}`;
}

let nextRequest = 0;

function abortError(): Error {
  return Object.assign(new Error("The request was cancelled"), { name: "AbortError" });
}

export function rustFetch(providerId: string, deps: RustFetchDeps = defaultDeps): FetchLike {
  const prefix = `${rustBaseUrl(providerId)}/`;
  return (url: string, init: RequestInitLike): Promise<ResponseLike> => {
    if (!url.startsWith(prefix))
      return Promise.reject(new Error(`Not a request for provider ${providerId}: ${url}`));
    const path = url.slice(prefix.length);
    const requestId = `req-${Date.now().toString(36)}-${(nextRequest++).toString(36)}`;

    // Chunks wait here until the adapter reads them.
    const queue: (string | { done: true } | { error: Error })[] = [];
    let wake: (() => void) | null = null;
    const push = (item: (typeof queue)[number]) => {
      queue.push(item);
      wake?.();
      wake = null;
    };

    return new Promise<ResponseLike>((resolve, reject) => {
      let started = false;
      const onEvent = (e: HttpEvent) => {
        switch (e.type) {
          case "head": {
            started = true;
            const headers = new Map(e.headers.map(([k, v]) => [k.toLowerCase(), v]));
            resolve({
              status: e.status,
              headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
              body: { [Symbol.asyncIterator]: () => chunks() },
              text: async () => {
                let all = "";
                for await (const c of chunks()) all += c;
                return all;
              },
            });
            break;
          }
          case "chunk":
            push(e.data);
            break;
          case "end":
            push({ done: true });
            break;
          case "cancelled":
            if (started) push({ error: abortError() });
            else reject(abortError());
            break;
          case "error":
            // Before a response arrives this is a connection failure (fetch rejects with TypeError).
            if (started) push({ error: new Error(e.message) });
            else reject(new TypeError(e.message));
            break;
        }
      };

      async function* chunks(): AsyncGenerator<string> {
        while (true) {
          const item = queue.shift();
          if (item === undefined) {
            await new Promise<void>((r) => (wake = r));
            continue;
          }
          if (typeof item === "string") yield item;
          else if ("done" in item) return;
          else throw item.error;
        }
      }

      const signal = init.signal;
      if (signal?.aborted) return reject(abortError());
      signal?.addEventListener(
        "abort",
        () => {
          // Stopping is best effort: if the request already ended there is nothing left to cancel.
          void Promise.resolve(deps.invoke("provider_cancel", { requestId })).catch(() => {});
          if (!started) reject(abortError());
          else push({ error: abortError() });
        },
        { once: true },
      );

      deps
        .invoke("provider_request", {
          providerId,
          requestId,
          path,
          method: init.method,
          headers: Object.entries(init.headers),
          body: init.body ?? null,
          onEvent: deps.channel(onEvent),
        })
        .catch((err: unknown) => {
          if (!started) reject(new TypeError(String(err)));
          else push({ error: new Error(String(err)) });
        });
    });
  };
}
