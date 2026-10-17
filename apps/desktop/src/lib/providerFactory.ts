// Builds a provider adapter for a configured provider. Requests go through Rust (rustFetch),
// which knows the real base URL and holds the key, so adapters never see either.
import {
  AnthropicProvider,
  GoogleProvider,
  OpenAICompatibleProvider,
  type OpenAICompatiblePresetName,
  type Provider,
} from "@local-chat/providers";
import type { ProviderConfig } from "./backend";
import { rustBaseUrl, rustFetch, type RustFetchDeps } from "./rustFetch";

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
    preset === "google"
  );
}

export function createProvider(config: ProviderConfig, deps?: RustFetchDeps): Provider {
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
  if (config.preset === "google") return new GoogleProvider({ fetch, baseUrl });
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
  });
}
