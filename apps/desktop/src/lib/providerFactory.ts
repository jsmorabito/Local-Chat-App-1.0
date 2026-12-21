// Builds a provider adapter for a configured provider. Requests go through Rust (rustFetch),
// which knows the real base URL and holds the key, so adapters never see either.
import {
  AnthropicProvider,
  ClaudeCodeProvider,
  GoogleProvider,
  OpenAICompatibleProvider,
  type OpenAICompatiblePresetName,
  redactRequest,
  redactText,
  type ClaudeCodeToolContext,
  type Provider,
  type RedactionOptions,
} from "@local-chat/providers";
import type { ProviderConfig, UsagePurpose } from "./backend";
import { claudeCodeRunner } from "./claudeCodeRunner";
import { rustBaseUrl, rustFetch, type RustFetchDeps } from "./rustFetch";
import { withUsage } from "./usage";

const OPENAI_COMPATIBLE: OpenAICompatiblePresetName[] = [
  "openai",
  "mistral",
  "deepinfra",
  "openrouter",
  "lmstudio",
  "ollama",
  "gpt4all",
  "generic",
];

export function isSupportedPreset(preset: string): boolean {
  return (
    (OPENAI_COMPATIBLE as string[]).includes(preset) ||
    preset === "anthropic" ||
    preset === "google" ||
    preset === "claude-code"
  );
}

/**
 * Every request a provider sends is redacted here as well, whatever built it (task 4.6). The
 * chat redacts first so it can show what it hid; this backstop catches any other caller, now
 * or later (the tool loop). Redacting text that was already redacted changes nothing.
 */
export function withRedaction(provider: Provider, options: RedactionOptions = {}): Provider {
  return {
    id: provider.id,
    capabilities: (model) => provider.capabilities(model),
    listModels: (o) => provider.listModels(o),
    stream: (request) => provider.stream(redactRequest(request, options).request),
  };
}

/** Things only some callers know about a reply. */
export interface ProviderExtras {
  /**
   * For a provider that runs its own tools (Claude Code): the chat the reply belongs to and its
   * permission mode, so those tool calls go through that chat's gate.
   */
  toolContext?: () => Pick<ClaudeCodeToolContext, "chatKey" | "mode"> | null;
  /** What the calls are for, in the usage log. Chat replies by default. */
  purpose?: UsagePurpose;
}

export function createProvider(
  config: ProviderConfig,
  deps?: RustFetchDeps,
  redaction: RedactionOptions = {},
  extras: ProviderExtras = {},
): Provider {
  return withUsage(
    withRedaction(createAdapter(config, deps, redaction, extras), redaction),
    extras.purpose ?? "chat",
  );
}

function createAdapter(
  config: ProviderConfig,
  deps: RustFetchDeps | undefined,
  redaction: RedactionOptions,
  extras: ProviderExtras,
): Provider {
  // The user's own Claude Code, signed in with their Claude plan: a program, not a server.
  if (config.preset === "claude-code") {
    const context = extras.toolContext;
    return new ClaudeCodeProvider({
      run: claudeCodeRunner(deps),
      ...(context
        ? {
            toolContext: () => {
              const chat = context();
              // Tool results are redacted like everything else before Claude Code sees them.
              return chat && { ...chat, redact: (text) => redactText(text, redaction).text };
            },
          }
        : {}),
    });
  }
  const fetch = rustFetch(config.id, deps);
  const baseUrl = rustBaseUrl(config.id);
  if (config.preset === "anthropic") {
    return new AnthropicProvider({
      fetch,
      baseUrl,
      // Without a custom base URL, Rust sends requests to api.anthropic.com itself, so the
      // default API's refusal fallbacks (D11) stay on.
      defaultApi: !config.baseUrl,
      // Rust's own transport errors are final; the SDK's retries would only repeat them slowly.
      maxRetries: 1,
    });
  }
  // Tests fail requests on purpose; waiting out a retry would hold their streams open.
  const retry = import.meta.env.MODE === "test" ? (false as const) : undefined;
  if (config.preset === "google") return new GoogleProvider({ fetch, baseUrl, retry });
  if (!isSupportedPreset(config.preset)) {
    throw new Error(`${config.label}: "${config.preset}" isn't a provider type this app knows`);
  }
  return new OpenAICompatibleProvider({
    preset: config.preset as OpenAICompatiblePresetName,
    fetch,
    baseUrl,
    // The user chose this provider and model; let tool calls through and let the provider
    // answer if the model can't use them. Images follow the preset's model table, so a model
    // that can't see them gets a notice instead of a failed request (task 4.3).
    capabilities: { toolCalls: true },
    retry,
  });
}
