// The "Helper model" setting: a second model for background work (the rolling summary and
// `delegate` helpers), so those don't need the chat's own, usually bigger, model. Unset, nothing
// changes. See docs/decisions.md, "Helper model".
import type { Provider } from "@local-chat/providers";
import type { ProviderConfig, Settings } from "./backend";
import { createProvider } from "./providerFactory";

export interface HelperPick {
  config: ProviderConfig;
  model: string;
}

/**
 * The provider and model chosen as the helper model, or null when none is set, its provider was
 * removed, or it has no model (neither its own nor the provider's default).
 */
export function pickHelperModel(
  settings: Pick<Settings, "providers"> & { helperModel?: Settings["helperModel"] },
): HelperPick | null {
  const chosen = settings.helperModel;
  if (!chosen) return null;
  const config = settings.providers.find((p) => p.id === chosen.providerId);
  const model = (chosen.model || config?.defaultModel || "").trim();
  return config && model ? { config, model } : null;
}

/**
 * The helper model ready to call for background work, or null when there isn't one or it can't
 * be built; callers then use the chat's own model.
 */
export function helperProvider(
  settings: Pick<Settings, "providers" | "redaction"> & { helperModel?: Settings["helperModel"] },
  make: typeof createProvider = createProvider,
): { provider: Provider; model: string } | null {
  const pick = pickHelperModel(settings);
  if (!pick) return null;
  try {
    return {
      provider: make(
        pick.config,
        undefined,
        { categories: settings.redaction ?? {} },
        { purpose: "helper" },
      ),
      model: pick.model,
    };
  } catch {
    return null;
  }
}
