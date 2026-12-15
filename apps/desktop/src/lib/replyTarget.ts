// Which provider and model answer the next message (task 4.1). A chat remembers the last ones
// used in its frontmatter (`provider`, `model`); the user can switch at any point, and every
// reply records the model and provider that wrote it (chat-format.md §2.3).
import type { Chat } from "@local-chat/chat-format";
import type { ProviderConfig } from "./backend";
import { modelDisplayName } from "./modelName";
import { isLocalProvider } from "./toolPolicy";

/** Providers that run on this computer and can list the models they have. */
export const LOCAL_PRESETS = ["ollama", "lmstudio", "gpt4all", "claude-code"];

/** Whether the provider runs on this computer and can list its models: a local type, Claude Code, or an OpenAI-compatible server at a local address (llama.cpp). */
export function listsOwnModels(provider: ProviderConfig): boolean {
  return LOCAL_PRESETS.includes(provider.preset) || isLocalProvider(provider);
}

/**
 * Why a spoken request would have nothing to answer it, or null if it is ready: no provider, or
 * the first one (the one a new chat starts on) has no default model and can't name one itself.
 */
export function quickActionBlocker(
  providers: ProviderConfig[],
  /** The provider and model the quick action setting names, if it names any. */
  chosen?: { providerId: string | null; model: string },
): string | null {
  if (providers.length === 0) {
    return "Add a provider in Settings › Models so there is a model to answer.";
  }
  const picked = chosen?.providerId ? providers.find((p) => p.id === chosen.providerId) : undefined;
  const provider = picked ?? providers[0]!;
  if (chosen?.model.trim() && picked) return null;
  if (provider.defaultModel?.trim() || listsOwnModels(provider)) return null;
  return `Set a model for ${provider.label} (here, or its default in Settings › Models), or quick actions won't know which model to use.`;
}

export interface Pick {
  providerId: string;
  model: string;
}

/**
 * The provider and model that wrote the chat's last reply, if that provider is still configured.
 * A reply records them in its own metadata, so this still works when the frontmatter doesn't
 * name a provider (or names one that is gone).
 */
export function lastReplyPick(providers: ProviderConfig[], chat: Chat | null): Pick | null {
  const messages = chat?.body.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    const meta = m.meta;
    if (m.role !== "assistant" || !meta?.provider) continue;
    // By id; by preset only when one provider has it (two servers of a kind can't be told apart).
    const byPreset = providers.filter((p) => p.preset === meta.provider);
    const match =
      providers.find((p) => p.id === meta.provider) ??
      (byPreset.length === 1 ? byPreset[0] : undefined);
    if (match)
      return { providerId: match.id, model: meta.model?.trim() || match.defaultModel || "" };
  }
  return null;
}

/**
 * The provider and model to start from in a chat: the chat's own if its provider is still
 * configured (matched by id, or by preset for files the old plugin wrote, which store
 * "openai" and the like), then the provider of the last reply, otherwise the first provider and
 * its default model.
 */
export function initialPick(
  providers: ProviderConfig[],
  chat: Chat | null,
  /** Where a chat with no provider of its own starts (the quick action's setting). */
  preferred?: Pick | null,
): Pick | null {
  const fields = chat?.frontmatter.fields;
  const savedProvider = fields?.provider?.trim();
  const savedModel = fields?.model?.trim();
  if (savedProvider) {
    const match =
      providers.find((p) => p.id === savedProvider) ??
      providers.find((p) => p.preset === savedProvider);
    if (match) return { providerId: match.id, model: savedModel || match.defaultModel || "" };
  }
  // The frontmatter names none that exists: carry on with whoever wrote the last reply, so a
  // chat doesn't quietly move to another provider.
  const lastUsed = lastReplyPick(providers, chat);
  if (lastUsed) return lastUsed;
  const wanted = preferred && providers.find((p) => p.id === preferred.providerId);
  if (preferred && wanted && !savedProvider) {
    return {
      providerId: wanted.id,
      model: preferred.model.trim() || wanted.defaultModel || "",
    };
  }
  const first = providers[0];
  return first ? { providerId: first.id, model: first.defaultModel ?? "" } : null;
}

/** Models to offer for a provider: its default plus every model this chat has used with it. */
export function suggestedModels(provider: ProviderConfig | undefined, chat: Chat | null): string[] {
  if (!provider) return [];
  const seen = new Set<string>();
  if (provider.defaultModel) seen.add(provider.defaultModel);
  for (const m of chat?.body.messages ?? []) {
    const meta = m.meta;
    if (m.role !== "assistant" || !meta?.model) continue;
    if (meta.provider === provider.id || meta.provider === provider.preset) seen.add(meta.model);
  }
  return [...seen];
}

/** "gpt-4.1 · Work" for a reply's label; the provider part is left out if it's unknown. */
export function replyLabel(
  meta: { model?: string; provider?: string } | undefined,
  modelLabel: string | undefined,
  providers: ProviderConfig[],
): string | null {
  const model = meta?.model ?? modelLabel;
  if (!model) return null;
  const provider = providers.find((p) => p.id === meta?.provider);
  const shown = modelDisplayName(model);
  return provider ? `${shown} · ${provider.label}` : shown;
}
