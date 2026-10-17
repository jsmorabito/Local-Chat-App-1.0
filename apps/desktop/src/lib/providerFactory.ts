// Builds a provider adapter for a configured provider. Requests go through Rust (rustFetch),
// which knows the real base URL and holds the key, so adapters never see either.
import {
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
  return (OPENAI_COMPATIBLE as string[]).includes(preset);
}

export function createProvider(config: ProviderConfig, deps?: RustFetchDeps): Provider {
  if (!isSupportedPreset(config.preset)) {
    // Anthropic and Gemini are wired up with provider settings (task 3.6).
    throw new Error(`${config.label}: ${config.preset} replies aren't available yet`);
  }
  return new OpenAICompatibleProvider({
    preset: config.preset as OpenAICompatiblePresetName,
    fetch: rustFetch(config.id, deps),
    baseUrl: rustBaseUrl(config.id),
    // The user chose this provider and model; let the request through and let the provider
    // answer if the model can't take something.
    capabilities: { toolCalls: true, images: true },
  });
}
