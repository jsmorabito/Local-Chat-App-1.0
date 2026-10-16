// Test helper: a fetch that serves canned responses, records requests, and can split the body
// into chunks of any size (to test parsing across chunk boundaries) or stall until aborted.
import type { FetchLike, RequestInitLike, ResponseLike } from "../http.js";

const { TextEncoder } = globalThis as unknown as {
  TextEncoder: new () => { encode(s: string): Uint8Array };
};

export interface CannedResponse {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
  /** Bytes per chunk; default sends the whole body in one chunk. */
  chunkSize?: number;
  /** How the body is exposed: a ReadableStream-like reader, an async iterable, or text() only. */
  shape?: "reader" | "iterable" | "text";
  /** After this many chunks, wait until the request is aborted, then reject like fetch does. */
  stallAfterChunks?: number;
}

export interface RecordedRequest extends Omit<RequestInitLike, "signal"> {
  url: string;
  json?: unknown;
}

export function fakeFetch(...responses: (CannedResponse | Error)[]) {
  const requests: RecordedRequest[] = [];
  const queue = [...responses];
  const fetch: FetchLike = async (url, init) => {
    const { signal, ...rest } = init;
    requests.push({ url, ...rest, ...(init.body ? { json: JSON.parse(init.body) } : {}) });
    const next = queue.shift();
    if (!next) throw new Error(`fakeFetch: no response queued for ${url}`);
    if (next instanceof Error) throw next;
    const canned: CannedResponse = next;
    const bytes = new TextEncoder().encode(next.body ?? "");
    const size = next.chunkSize ?? Math.max(1, bytes.length);
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.slice(i, i + size));

    async function* iterate(): AsyncGenerator<Uint8Array> {
      for (const [i, chunk] of chunks.entries()) {
        if (canned.stallAfterChunks !== undefined && i >= canned.stallAfterChunks) {
          await new Promise<void>((_, reject) => {
            const fail = () =>
              reject(
                Object.assign(new Error("This operation was aborted"), { name: "AbortError" }),
              );
            if (signal?.aborted) fail();
            signal?.addEventListener("abort", fail, { once: true });
          });
        }
        await Promise.resolve();
        yield chunk;
      }
    }

    const headers = new Map(
      Object.entries(next.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
    );
    const response: ResponseLike = {
      status: next.status ?? 200,
      headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
      text: async () => next.body ?? "",
    };
    const shape = next.shape ?? "reader";
    if (shape === "iterable") {
      response.body = { [Symbol.asyncIterator]: () => iterate() };
    } else if (shape === "reader") {
      response.body = {
        getReader() {
          const it = iterate();
          return {
            read: async () => {
              const r = await it.next();
              return r.done ? { done: true } : { done: false, value: r.value };
            },
            cancel: async () => {
              await it.return(undefined);
            },
            releaseLock() {},
          };
        },
      };
    }
    return response;
  };
  return {
    fetch,
    requests,
    get pending() {
      return queue.length;
    },
  };
}
