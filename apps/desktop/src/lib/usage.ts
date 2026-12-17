// Keeps a local count of what each model call used (docs/decisions.md, "Insights and usage").
// Every provider built by `createProvider` is wrapped here, so a call is counted wherever it
// starts. Only the provider, model, token counts and what the call was for are kept, never any
// text. A failure to log never reaches the caller.
import type { Provider, StreamEvent } from "@local-chat/providers";
import { recordUsage, type UsagePurpose } from "./backend";

/** The provider as it was before it was wrapped, so a call is counted once under one purpose. */
const unwrapped = new WeakMap<Provider, Provider>();

export function withUsage(provider: Provider, purpose: UsagePurpose = "chat"): Provider {
  const base = unwrapped.get(provider) ?? provider;
  const wrapped: Provider = {
    id: base.id,
    capabilities: (model) => base.capabilities(model),
    listModels: (o) => base.listModels(o),
    async *stream(request) {
      let model = request.model;
      let counted = false;
      const count = (input: number | undefined, output: number | undefined) => {
        if (counted) return;
        counted = true;
        void recordUsage(base.id, model, input, output, purpose).catch(() => {});
      };
      try {
        for await (const event of base.stream(request) as AsyncIterable<StreamEvent>) {
          if (event.type === "model") model = event.model;
          else if (event.type === "usage") count(event.usage.inputTokens, event.usage.outputTokens);
          yield event;
        }
      } finally {
        // No `usage` event (some local servers): still a call, with unknown tokens. A call that
        // failed before any answer, or was stopped, is counted the same way.
        count(undefined, undefined);
      }
    },
  };
  unwrapped.set(wrapped, base);
  return wrapped;
}

/** The same provider, counted under another purpose (a summary for compaction, say). */
export function forPurpose(provider: Provider, purpose: UsagePurpose): Provider {
  return withUsage(provider, purpose);
}
