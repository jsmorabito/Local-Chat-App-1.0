// Words for the secret-redaction indicator and settings (task 4.6). Detection itself lives in
// the shared providers package (redact.ts); every request is redacted before it leaves the app.
import type { SecretCategory } from "@local-chat/providers";

export const CATEGORY_LABELS: Record<
  SecretCategory,
  { one: string; many: string; setting: string }
> = {
  apiKeys: {
    one: "API key",
    many: "API keys",
    setting: "API keys (OpenAI, Anthropic, GitHub, AWS and others)",
  },
  tokens: {
    one: "access token",
    many: "access tokens",
    setting: "Access tokens and passwords in URLs",
  },
  jwt: { one: "JSON web token", many: "JSON web tokens", setting: "JSON web tokens" },
  privateKeys: { one: "private key", many: "private keys", setting: "Private keys (PEM blocks)" },
  cardNumbers: { one: "card number", many: "card numbers", setting: "Payment card numbers" },
};

export const CATEGORY_ORDER: SecretCategory[] = [
  "apiKeys",
  "tokens",
  "jwt",
  "privateKeys",
  "cardNumbers",
];

export type Counts = Partial<Record<SecretCategory, number>>;

export function totalOf(counts: Counts): number {
  return Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
}

/** "1 API key and 2 access tokens" (empty when nothing was found). */
export function describeCounts(counts: Counts): string {
  const parts = CATEGORY_ORDER.filter((c) => (counts[c] ?? 0) > 0).map((c) => {
    const n = counts[c]!;
    return `${n} ${n === 1 ? CATEGORY_LABELS[c].one : CATEGORY_LABELS[c].many}`;
  });
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/**
 * What was hidden for each reply, by reply id. Kept outside the chat view, which is re-created
 * when a new chat or a branch opens while its first reply streams.
 */
const hiddenByReply = new Map<string, Counts>();

export function rememberHidden(replyId: string, counts: Counts): void {
  hiddenByReply.set(replyId, counts);
}

export function hiddenFor(replyId: string | undefined): Counts | undefined {
  return replyId ? hiddenByReply.get(replyId) : undefined;
}

/** Secrets the redactor would hide in `findings`, counted per category. */
export function countFindings(findings: { category: SecretCategory }[]): Counts {
  const out: Counts = {};
  for (const f of findings) out[f.category] = (out[f.category] ?? 0) + 1;
  return out;
}
