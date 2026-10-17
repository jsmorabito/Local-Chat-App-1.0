/// <reference types="node" />
// Each provider family end to end through the Rust transport (task 3.6c), with the backend
// faked at the channel: requests carry only a provider id and a path, never a key or a host.
import { readFileSync } from "node:fs";
import { collect } from "@local-chat/providers";
import { describe, expect, it } from "vitest";
import type { ProviderConfig } from "./backend";
import { createProvider } from "./providerFactory";
import type { HttpEvent, RustFetchDeps } from "./rustFetch";

const fixture = (path: string) =>
  readFileSync(
    new URL(`../../../../packages/providers/test/fixtures/${path}`, import.meta.url),
    "utf8",
  );

interface Sent {
  providerId: string;
  path: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

/** A fake Rust side: answers each provider_request with `reply(path)`, split into chunks. */
function backend(reply: (path: string) => { status?: number; body: string; type?: string }) {
  const sent: Sent[] = [];
  const deps: RustFetchDeps = {
    invoke: async (cmd, args) => {
      if (cmd !== "provider_request") return null;
      const send = (args.onEvent as { send: (e: HttpEvent) => void }).send;
      const headers = Object.fromEntries(
        (args.headers as [string, string][]).map(([k, v]) => [k.toLowerCase(), v]),
      );
      sent.push({
        providerId: args.providerId as string,
        path: args.path as string,
        method: args.method as string,
        headers,
        body: (args.body as string | null) ?? null,
      });
      const r = reply(args.path as string);
      setTimeout(() => {
        send({
          type: "head",
          status: r.status ?? 200,
          headers: [["content-type", r.type ?? "text/event-stream"]],
        });
        // Odd-sized chunks, so events and characters are split across them.
        for (let i = 0; i < r.body.length; i += 37)
          send({ type: "chunk", data: r.body.slice(i, i + 37) });
        send({ type: "end" });
      }, 0);
      return null;
    },
    channel: (onEvent) => ({ send: onEvent }),
  };
  return { deps, sent };
}

const ask = {
  messages: [{ role: "user" as const, content: [{ type: "text" as const, text: "Stages?" }] }],
};

describe("providers through the Rust transport", () => {
  it("streams an Anthropic reply, with refusal fallbacks on for the default API", async () => {
    const b = backend(() => ({ body: fixture("anthropic/text.sse") }));
    const config: ProviderConfig = { id: "p-a", label: "Claude", preset: "anthropic" };
    const provider = createProvider(config, b.deps);
    const result = await collect(provider.stream({ model: "claude-opus-5-5", ...ask }));
    expect(result.text).toBe("Three stages: S-IC, S-II and S-IVB 🚀");
    const req = b.sent[0]!;
    expect(req.providerId).toBe("p-a");
    expect(req.path).toMatch(/^v1\/messages(\?beta=true)?$/);
    expect(req.method).toBe("POST");
    // The webview only has a stand-in key; Rust drops it and adds the real one.
    expect(req.headers["x-api-key"]).toBe("added-by-transport");
    expect(req.headers.authorization).toBeUndefined();
    const body = JSON.parse(req.body!) as Record<string, unknown>;
    expect(body.fallbacks).toBe("default");
    expect(req.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
  });

  it("leaves fallbacks off when the user points Anthropic somewhere else", async () => {
    const b = backend(() => ({ body: fixture("anthropic/text.sse") }));
    const provider = createProvider(
      { id: "p-a", label: "Proxy", preset: "anthropic", baseUrl: "https://proxy.example.com" },
      b.deps,
    );
    await collect(provider.stream({ model: "claude-opus-5-5", ...ask }));
    expect(JSON.parse(b.sent[0]!.body!)).not.toHaveProperty("fallbacks");
  });

  it("lists Anthropic models", async () => {
    const b = backend(() => ({ body: fixture("anthropic/models.json"), type: "application/json" }));
    const models = await createProvider(
      { id: "p-a", label: "Claude", preset: "anthropic" },
      b.deps,
    ).listModels();
    expect(models.length).toBeGreaterThan(0);
    expect(b.sent[0]!.path).toMatch(/^v1\/models/);
  });

  it("streams a Gemini reply without sending a key from the webview", async () => {
    const b = backend(() => ({ body: fixture("google/text.sse") }));
    const provider = createProvider({ id: "p-g", label: "Gemini", preset: "google" }, b.deps);
    const result = await collect(provider.stream({ model: "gemini-3-pro-preview", ...ask }));
    expect(result.text.length).toBeGreaterThan(0);
    const req = b.sent[0]!;
    expect(req.path).toBe("models/gemini-3-pro-preview:streamGenerateContent?alt=sse");
    expect(req.headers["x-goog-api-key"]).toBeUndefined();
    expect(req.path).not.toMatch(/key=/);
  });

  it("lists Gemini models across pages", async () => {
    const b = backend((path) => ({
      body: fixture(
        path.includes("pageToken") ? "google/models-page2.json" : "google/models-page1.json",
      ),
      type: "application/json",
    }));
    const models = await createProvider(
      { id: "p-g", label: "Gemini", preset: "google" },
      b.deps,
    ).listModels();
    expect(b.sent.length).toBe(2);
    expect(models.length).toBeGreaterThan(0);
    expect(models.every((m) => !m.id.startsWith("models/"))).toBe(true);
  });

  it("streams an OpenAI-compatible reply", async () => {
    const b = backend(() => ({ body: fixture("openai-compatible/openai-text.sse") }));
    const provider = createProvider({ id: "p-o", label: "OpenAI", preset: "openai" }, b.deps);
    const result = await collect(provider.stream({ model: "gpt-4.1", ...ask }));
    expect(result.text.length).toBeGreaterThan(0);
    expect(b.sent[0]!.path).toBe("chat/completions");
    expect(b.sent[0]!.headers.authorization).toBeUndefined();
  });

  it("turns an Anthropic error status into a provider error", async () => {
    const b = backend(() => ({
      status: 401,
      type: "application/json",
      body: JSON.stringify({
        type: "error",
        error: { type: "authentication_error", message: "invalid x-api-key" },
      }),
    }));
    const provider = createProvider({ id: "p-a", label: "Claude", preset: "anthropic" }, b.deps);
    await expect(
      collect(provider.stream({ model: "claude-opus-5-5", ...ask })),
    ).rejects.toMatchObject({
      kind: "auth",
    });
  });
});
