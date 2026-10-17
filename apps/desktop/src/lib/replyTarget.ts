// Which provider and model answer the next message (task 4.1). A chat remembers the last ones
// used in its frontmatter (`provider`, `model`); the user can switch at any point, and every
// reply records the model and provider that wrote it (chat-format.md §2.3).
import type { Chat } from "@local-chat/chat-format";
import type { ProviderConfig } from "./backend";

export interface Pick {
  providerId: string;
  model: string;
}

/**
 * The provider and model to start from in a chat: the chat's own if its provider is still
 * configured (matched by id, or by preset for files the old plugin wrote, which store
 * "openai" and the like), otherwise the first provider and its default model.
 */
export function initialPick(providers: ProviderConfig[], chat: Chat | null): Pick | null {
  const fields = chat?.frontmatter.fields;
  const savedProvider = fields?.provider?.trim();
  const savedModel = fields?.model?.trim();
  if (savedProvider) {
    const match =
      providers.find((p) => p.id === savedProvider) ??
      providers.find((p) => p.preset === savedProvider);
    if (match) return { providerId: match.id, model: savedModel || match.defaultModel || "" };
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
  return provider ? `${model} · ${provider.label}` : model;
}
