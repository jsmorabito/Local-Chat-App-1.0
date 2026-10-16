// Secret redaction (build plan task 1.7): before a request goes to a provider, replace
// recognizable secrets with placeholders. Detection favours precision over recall: API keys are
// matched by known prefixes, card numbers need a brand prefix and a valid Luhn checksum, and
// generic `name = value` secrets need a value that looks random. Ordinary prose, UUIDs, hashes
// and the chat format's own ids are left alone.
import type { ChatRequest, ContentBlock } from "./types.js";

export type SecretCategory = "apiKeys" | "tokens" | "jwt" | "privateKeys" | "cardNumbers";

export const SECRET_CATEGORIES: readonly SecretCategory[] = [
  "apiKeys",
  "tokens",
  "jwt",
  "privateKeys",
  "cardNumbers",
];

export interface RedactionOptions {
  /** Categories to redact; all are on unless set to false (per-category user setting, task 4.6). */
  categories?: Partial<Record<SecretCategory, boolean>>;
}

export interface Finding {
  category: SecretCategory;
  /** What kind of secret, for example `anthropic`, `bearer` or `rsa`. */
  kind: string;
  placeholder: string;
}

interface Detector {
  category: SecretCategory;
  kind: string;
  pattern: RegExp;
  /** Which capture group holds the secret; 0 (default) means the whole match. */
  group?: number;
  /** Extra check on the secret text. */
  accept?: (secret: string) => boolean;
}

const hasDigit = (s: string) => /\d/.test(s);
const hasLetter = (s: string) => /[A-Za-z]/.test(s);

/** Values that look like a real secret rather than a word, a variable name or a placeholder. */
function looksRandom(s: string): boolean {
  if (s.length < 8 || !hasDigit(s) || !hasLetter(s)) return false;
  if (/^(x+|\*+|<[^>]*>|\$\{[^}]*\}|\{\{.*\}\})$/i.test(s)) return false;
  return new Set(s).size >= 6;
}

/** Luhn checksum, for card numbers. */
export function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

const CARD_BRANDS =
  /^(4\d{12}(\d{3}){0,2}|5[1-5]\d{14}|2(2[2-9][1-9]|2[3-9]\d|[3-6]\d\d|7[01]\d|720)\d{12}|3[47]\d{13}|6(011|5\d\d|4[4-9]\d)\d{12,15}|35(2[89]|[3-8]\d)\d{12,15}|3(0[0-5]|[68]\d)\d{11})$/;

// Word boundaries that also treat `-` and `_` as part of a token.
const B = "(?<![A-Za-z0-9_-])";
const E = "(?![A-Za-z0-9_-])";

const DETECTORS: Detector[] = [
  // Private keys first: a PEM block can contain text other detectors would also match.
  {
    category: "privateKeys",
    kind: "pem",
    pattern:
      /-----BEGIN ((?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?)-----[\s\S]*?(?:-----END \1-----|$)/g,
  },
  {
    category: "apiKeys",
    kind: "anthropic",
    pattern: new RegExp(`${B}sk-ant-(?:api|admin|oat)\\d{2}-[A-Za-z0-9_-]{20,}${E}`, "g"),
  },
  {
    category: "apiKeys",
    kind: "openrouter",
    pattern: new RegExp(`${B}sk-or-v1-[a-f0-9]{48,}${E}`, "g"),
  },
  {
    category: "apiKeys",
    kind: "openai",
    pattern: new RegExp(`${B}sk-(?:proj-|svcacct-|admin-|None-)?[A-Za-z0-9_-]{20,}${E}`, "g"),
    accept: (s) => hasDigit(s) && !s.startsWith("sk-ant-") && !s.startsWith("sk-or-"),
  },
  {
    category: "apiKeys",
    kind: "google",
    pattern: new RegExp(`${B}AIza[0-9A-Za-z_-]{35}${E}`, "g"),
  },
  {
    category: "apiKeys",
    kind: "github",
    pattern: new RegExp(`${B}(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})${E}`, "g"),
  },
  { category: "apiKeys", kind: "aws", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  {
    category: "apiKeys",
    kind: "slack",
    pattern: new RegExp(`${B}xox[abposr]-[A-Za-z0-9-]{10,}${E}`, "g"),
    accept: hasDigit,
  },
  {
    category: "apiKeys",
    kind: "stripe",
    pattern: new RegExp(`${B}(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}${E}`, "g"),
  },
  {
    category: "apiKeys",
    kind: "huggingface",
    pattern: new RegExp(`${B}hf_[A-Za-z0-9]{30,}${E}`, "g"),
    accept: hasDigit,
  },
  { category: "apiKeys", kind: "groq", pattern: new RegExp(`${B}gsk_[A-Za-z0-9]{40,}${E}`, "g") },
  { category: "apiKeys", kind: "xai", pattern: new RegExp(`${B}xai-[A-Za-z0-9]{40,}${E}`, "g") },
  { category: "apiKeys", kind: "npm", pattern: new RegExp(`${B}npm_[A-Za-z0-9]{36}${E}`, "g") },
  {
    category: "apiKeys",
    kind: "sendgrid",
    pattern: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g,
  },
  {
    category: "jwt",
    kind: "jwt",
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{10,}/g,
  },
  {
    category: "tokens",
    kind: "bearer",
    pattern: /\b(?:Bearer|Token)\s+([A-Za-z0-9._~+/-]{20,}=*)/g,
    group: 1,
    accept: (s) => hasDigit(s) && hasLetter(s),
  },
  {
    category: "tokens",
    kind: "url-password",
    pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:([^\s@/]{3,})@/gi,
    group: 1,
  },
  {
    category: "tokens",
    kind: "assignment",
    // api_key = "…", "client_secret": "…", PASSWORD=…, access-token: …
    pattern:
      /(?:\b|_)(?:api[_-]?key|apikey|secret(?:[_-]?key)?|client[_-]?secret|access[_-]?token|auth[_-]?token|refresh[_-]?token|token|password|passwd|pwd)["']?\s*[:=]\s*["']?([A-Za-z0-9_\-./+=!@#$%^&*~]{8,})/gi,
    group: 1,
    accept: looksRandom,
  },
  {
    category: "cardNumbers",
    kind: "card",
    pattern: /(?<![\d.-])(?:\d[ -]?){12,18}\d(?![\d.-])/g,
    accept: (s) => {
      const digits = s.replace(/[ -]/g, "");
      // Separators must be consistent groups (4-4-4-4, 4-6-5) or absent.
      if (/[ -]/.test(s) && !/^\d{4}([ -])\d{4,6}(\1\d{4,5}){1,3}$/.test(s)) return false;
      return CARD_BRANDS.test(digits) && luhnValid(digits);
    },
  },
];

const PLACEHOLDER_NAMES: Record<SecretCategory, string> = {
  apiKeys: "api_key",
  tokens: "token",
  jwt: "jwt",
  privateKeys: "private_key",
  cardNumbers: "card_number",
};

/**
 * Redacts text and remembers which secret got which placeholder, so the same secret gets the
 * same placeholder everywhere in a request (the model can still tell secrets apart).
 */
export class Redactor {
  private readonly enabled: SecretCategory[];
  private readonly bySecret = new Map<string, string>();
  private readonly counters = new Map<SecretCategory, number>();
  /** Every redaction made, in order (one entry per secret, not per occurrence). */
  readonly findings: Finding[] = [];

  constructor(options: RedactionOptions = {}) {
    this.enabled = SECRET_CATEGORIES.filter((c) => options.categories?.[c] !== false);
  }

  /** Placeholder → original secret, for showing the user what was hidden. Never send this. */
  get secrets(): Map<string, string> {
    return new Map([...this.bySecret].map(([secret, placeholder]) => [placeholder, secret]));
  }

  /** Number of distinct secrets redacted, per category. */
  counts(): Record<SecretCategory, number> {
    const out = Object.fromEntries(SECRET_CATEGORIES.map((c) => [c, 0])) as Record<
      SecretCategory,
      number
    >;
    for (const f of this.findings) out[f.category]++;
    return out;
  }

  redact(text: string): string {
    if (!text || this.enabled.length === 0) return text;
    type Span = { start: number; end: number; secret: string; detector: Detector };
    const spans: Span[] = [];
    for (const detector of DETECTORS) {
      if (!this.enabled.includes(detector.category)) continue;
      for (const m of text.matchAll(detector.pattern)) {
        const group = detector.group ?? 0;
        const secret = m[group];
        if (!secret) continue;
        if (detector.accept && !detector.accept(secret)) continue;
        const start = m.index! + (group === 0 ? 0 : m[0].lastIndexOf(secret));
        spans.push({ start, end: start + secret.length, secret, detector });
      }
    }
    if (!spans.length) return text;
    // Earlier detectors win on overlap (private keys before everything), then longer spans.
    const order = new Map(DETECTORS.map((d, i) => [d, i]));
    spans.sort(
      (a, b) =>
        order.get(a.detector)! - order.get(b.detector)! || b.end - b.start - (a.end - a.start),
    );
    const kept: Span[] = [];
    for (const span of spans) {
      if (!kept.some((k) => span.start < k.end && k.start < span.end)) kept.push(span);
    }
    kept.sort((a, b) => a.start - b.start);
    let out = "";
    let last = 0;
    for (const span of kept) {
      out += text.slice(last, span.start) + this.placeholderFor(span.secret, span.detector);
      last = span.end;
    }
    return out + text.slice(last);
  }

  private placeholderFor(secret: string, detector: Detector): string {
    const existing = this.bySecret.get(secret);
    if (existing) return existing;
    const n = (this.counters.get(detector.category) ?? 0) + 1;
    this.counters.set(detector.category, n);
    const placeholder = `[REDACTED:${PLACEHOLDER_NAMES[detector.category]}#${n}]`;
    this.bySecret.set(secret, placeholder);
    this.findings.push({ category: detector.category, kind: detector.kind, placeholder });
    return placeholder;
  }
}

/** Redact one string with a fresh Redactor. */
export function redactText(
  text: string,
  options?: RedactionOptions,
): { text: string; findings: Finding[] } {
  const r = new Redactor(options);
  return { text: r.redact(text), findings: r.findings };
}

/** Redact every string inside a JSON-like value (tool inputs), keeping its shape. */
function redactValue(value: unknown, r: Redactor): unknown {
  if (typeof value === "string") return r.redact(value);
  if (Array.isArray(value)) return value.map((v) => redactValue(v, r));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactValue(v, r)]));
  }
  return value;
}

function redactBlock(block: ContentBlock, r: Redactor): ContentBlock {
  switch (block.type) {
    case "text":
      return { ...block, text: r.redact(block.text) };
    case "tool_result":
      return { ...block, content: r.redact(block.content) };
    case "tool_call":
      return { ...block, input: redactValue(block.input, r) };
    default:
      // Images and signed thinking blocks must reach the provider unchanged.
      return block;
  }
}

/**
 * Redact a whole request: system prompt, text, tool inputs and tool results. Returns a new
 * request (the original is untouched) and the Redactor, whose `counts()` feed the UI indicator.
 */
export function redactRequest(
  request: ChatRequest,
  options?: RedactionOptions,
): { request: ChatRequest; redactor: Redactor } {
  const r = new Redactor(options);
  const out: ChatRequest = {
    ...request,
    messages: request.messages.map((m) => ({
      ...m,
      content: m.content.map((b) => redactBlock(b, r)),
    })),
  };
  if (request.system !== undefined) out.system = r.redact(request.system);
  return { request: out, redactor: r };
}
