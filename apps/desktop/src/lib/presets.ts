// What the Providers screen shows for each preset. Base URLs mirror provider_http.rs (Rust is
// the one that decides where requests go; these are only placeholders and labels).
import { isSupportedPreset } from "./providerFactory";

export interface PresetInfo {
  id: string;
  label: string;
  /** Shown as the base URL placeholder; empty when the user must give one. */
  baseUrl: string;
  /** Runs on this machine: usually no key. */
  local: boolean;
}

export const PRESETS: PresetInfo[] = [
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", local: false },
  { id: "anthropic", label: "Anthropic", baseUrl: "https://api.anthropic.com", local: false },
  {
    id: "claude-code",
    label: "Claude Code (your Claude plan)",
    baseUrl: "",
    local: true,
  },
  {
    id: "google",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    local: false,
  },
  { id: "mistral", label: "Mistral", baseUrl: "https://api.mistral.ai/v1", local: false },
  {
    id: "deepinfra",
    label: "DeepInfra",
    baseUrl: "https://api.deepinfra.com/v1/openai",
    local: false,
  },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", local: false },
  {
    id: "ollama",
    label: "Ollama (on this computer)",
    baseUrl: "http://localhost:11434/v1",
    local: true,
  },
  {
    id: "lmstudio",
    label: "LM Studio (on this computer)",
    baseUrl: "http://localhost:1234/v1",
    local: true,
  },
  {
    id: "gpt4all",
    label: "GPT4All (on this computer)",
    baseUrl: "http://localhost:4891/v1",
    local: true,
  },
  { id: "generic", label: "Other OpenAI-compatible server", baseUrl: "", local: false },
];

export function presetInfo(id: string): PresetInfo {
  return PRESETS.find((p) => p.id === id) ?? { id, label: id, baseUrl: "", local: false };
}

/** Whether the app can fetch this preset's model list (every preset it can talk to). */
export function canListModels(preset: string): boolean {
  return isSupportedPreset(preset);
}
