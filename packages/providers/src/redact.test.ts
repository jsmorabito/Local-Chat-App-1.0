import { describe, expect, it } from "vitest";
import { Redactor, luhnValid, redactRequest, redactText } from "./redact.js";
import type { ChatRequest } from "./types.js";

// Fake secrets are assembled at runtime so no secret-shaped literal is committed (and secret
// scanners don't flag this file). The generator is seeded, so tests are deterministic.
function fake(
  prefix: string,
  length: number,
  alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
  seed = 7,
): string {
  let s = prefix;
  let x = (seed * 2654435761) >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    // xorshift32: every output bit varies, unlike a low-bit LCG.
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    s += alphabet[x % alphabet.length];
  }
  return s;
}
const HEX = "0123456789abcdef";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const B64URL = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_";

const secrets: [string, string, string][] = [
  // [category placeholder name, kind, secret]
  ["api_key", "anthropic", "sk-ant-" + "api03-" + fake("", 90, B64URL)],
  ["api_key", "openai", "sk-" + "proj-" + fake("", 48, B64URL, 3)],
  ["api_key", "openai", "sk-" + fake("", 48, undefined, 11)],
  ["api_key", "openrouter", "sk-" + "or-v1-" + fake("", 64, HEX)],
  ["api_key", "google", "AI" + "za" + fake("", 35, B64URL, 5)],
  ["api_key", "github", "gh" + "p_" + fake("", 36, undefined, 9)],
  ["api_key", "github", "github" + "_pat_" + fake("", 82, undefined, 13)],
  ["api_key", "aws", "AK" + "IA" + fake("", 16, UPPER)],
  [
    "api_key",
    "slack",
    "xo" + "xb-" + fake("", 12, "0123456789") + "-" + fake("", 24, undefined, 2),
  ],
  ["api_key", "stripe", "sk" + "_live_" + fake("", 24, undefined, 4)],
  ["api_key", "huggingface", "h" + "f_" + fake("", 34, undefined, 6)],
  ["api_key", "groq", "gs" + "k_" + fake("", 52, undefined, 8)],
  ["api_key", "xai", "xa" + "i-" + fake("", 80, undefined, 10)],
  ["api_key", "npm", "np" + "m_" + fake("", 36, undefined, 12)],
  ["api_key", "sendgrid", "S" + "G." + fake("", 22, B64URL, 14) + "." + fake("", 43, B64URL, 15)],
  [
    "jwt",
    "jwt",
    "ey" +
      "J" +
      fake("", 30, B64URL, 16) +
      ".ey" +
      "J" +
      fake("", 60, B64URL, 17) +
      "." +
      fake("", 43, B64URL, 18),
  ],
];

describe("detects secrets", () => {
  for (const [name, kind, secret] of secrets) {
    it(`${kind} (${secret.slice(0, 8)}…)`, () => {
      const { text, findings } = redactText(`Here is my key: ${secret} — please use it.`);
      expect(text).toBe(`Here is my key: [REDACTED:${name}#1] — please use it.`);
      expect(findings).toEqual([
        { category: expect.any(String), kind, placeholder: `[REDACTED:${name}#1]` },
      ]);
    });
  }

  it("bearer tokens in headers and curl commands", () => {
    const token = fake("", 40, B64URL, 21);
    const { text } = redactText(
      `curl -H "Authorization: Bearer ${token}" https://api.example.invalid`,
    );
    expect(text).toBe(
      `curl -H "Authorization: Bearer [REDACTED:token#1]" https://api.example.invalid`,
    );
  });

  it("passwords in URLs", () => {
    expect(redactText("postgres://admin:" + "s3cretPw9" + "@db.internal:5432/app").text).toBe(
      "postgres://admin:[REDACTED:token#1]@db.internal:5432/app",
    );
  });

  it("random-looking values assigned to secret-ish names, in env files, JSON and YAML", () => {
    const v1 = fake("", 32, undefined, 22);
    const v2 = fake("", 24, undefined, 23);
    const v3 = fake("", 16, undefined, 24) + "9";
    const input = `OPENAI_API_KEY=${v1}\n{"client_secret": "${v2}"}\npassword: ${v3}`;
    expect(redactText(input).text).toBe(
      'OPENAI_API_KEY=[REDACTED:token#1]\n{"client_secret": "[REDACTED:token#2]"}\npassword: [REDACTED:token#3]',
    );
  });

  it("whole private key blocks, including an unterminated paste", () => {
    const body = fake("", 64, B64URL + "+/", 25) + "\n" + fake("", 64, B64URL + "+/", 26);
    const pem = `-----BEGIN RSA PRIVATE KEY-----\n${body}\n-----END RSA PRIVATE KEY-----`;
    expect(redactText(`key:\n${pem}\ndone`).text).toBe("key:\n[REDACTED:private_key#1]\ndone");
    expect(redactText(`-----BEGIN OPENSSH PRIVATE KEY-----\n${body}`).text).toBe(
      "[REDACTED:private_key#1]",
    );
    // A public key or certificate is not a secret.
    const cert = `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----`;
    expect(redactText(cert).text).toBe(cert);
  });

  it("card numbers with valid checksums and brand prefixes", () => {
    for (const card of [
      "4111 1111 1111 1111",
      "5555-5555-5555-4444",
      "378282246310005",
      "6011111111111117",
      "4012888888881881",
    ]) {
      expect(redactText(`card ${card}, exp 12/29`).text).toBe(
        "card [REDACTED:card_number#1], exp 12/29",
      );
    }
  });
});

describe("leaves normal text alone", () => {
  const prose = [
    "The skeleton key opened every door; she was the bearer of bad news.",
    "Use sk-learn or scikit-learn for this — the sk- prefix alone isn't a key.",
    "My password is long and my token is a metaphor.",
    "token = getToken(user)\npassword = input('Password: ')\napi_key = os.environ['API_KEY']",
    "API_KEY=${OPENAI_API_KEY}\nSECRET=<your-secret-here>\nTOKEN=xxxxxxxxxxxxxxxx",
    "Chat id 3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07, message m_a1b2c3d4, commit 3355a44f0c1e9b2d7a6c5b4e3f2a1b0c9d8e7f6a.",
    "ISBN 978-0-306-40615-7 and 9780306406157; order 1760600000000; call +1 555 123 4567.",
    "IBAN DE89 3704 0044 0532 0130 00 and invoice 4111-1111-1111-1112 (bad checksum).",
    "eyJhbGciOiJIUzI1NiJ9 alone is just base64 of a header.",
    "Colours #ff0000 and #00ff00; version 2026.10.16; 1,234,567,890,123 people.",
    "Ask AIza about it — a name, not a key.",
    "The AKIA prefix appears in AWS docs as AKIA… without a full key.",
    "-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA\n-----END PUBLIC KEY-----",
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "Bearer bonds and Token Ring networks were 1980s technology.",
    "https://example.com/path?user=alice and mailto:alice@example.com",
  ];
  for (const text of prose) {
    it(JSON.stringify(text.slice(0, 50)), () => {
      expect(redactText(text)).toEqual({ text, findings: [] });
    });
  }
});

describe("placeholders", () => {
  it("give the same secret the same placeholder across a request", () => {
    const a = "sk-" + "proj-" + fake("", 48, B64URL, 31);
    const b = "sk-" + "proj-" + fake("", 48, B64URL, 32);
    const r = new Redactor();
    expect(r.redact(`${a} then ${b}`)).toBe("[REDACTED:api_key#1] then [REDACTED:api_key#2]");
    expect(r.redact(`again ${a}`)).toBe("again [REDACTED:api_key#1]");
    expect(r.counts()).toEqual({ apiKeys: 2, tokens: 0, jwt: 0, privateKeys: 0, cardNumbers: 0 });
    expect(r.secrets.get("[REDACTED:api_key#2]")).toBe(b);
  });

  it("let categories be turned off", () => {
    const key = "gh" + "p_" + fake("", 36, undefined, 33);
    const text = `${key} and 4111 1111 1111 1111`;
    expect(redactText(text, { categories: { cardNumbers: false } }).text).toBe(
      "[REDACTED:api_key#1] and 4111 1111 1111 1111",
    );
    expect(redactText(text, { categories: { apiKeys: false, cardNumbers: false } }).text).toBe(
      text,
    );
  });

  it("prefer the most specific detector when matches overlap", () => {
    const key = "sk-" + "ant-api03-" + fake("", 90, B64URL, 34);
    const { findings, text } = redactText(`ANTHROPIC_API_KEY=${key}`);
    expect(text).toBe("ANTHROPIC_API_KEY=[REDACTED:api_key#1]");
    expect(findings.map((f) => f.kind)).toEqual(["anthropic"]);
  });

  it("handle long text quickly", () => {
    const big = (
      "Normal prose with numbers 12345 and words. ".repeat(2000) +
      "sk-" +
      "proj-" +
      fake("", 48, B64URL, 35) +
      " "
    ).repeat(5);
    const start = performance.now();
    const { findings } = redactText(big);
    expect(findings).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

const { performance } = globalThis as unknown as { performance: { now(): number } };

describe("whole requests", () => {
  it("redact system, text, tool inputs and tool results but not images or thinking", () => {
    const key = "sk-" + "proj-" + fake("", 48, B64URL, 41);
    const request: ChatRequest = {
      model: "m",
      system: `Use ${key} for the API.`,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: `my key is ${key}` },
            {
              type: "image",
              mediaType: "image/png",
              data: "sk-notreallyakeybutbase64data0000000000",
            },
          ],
        },
        {
          role: "assistant",
          content: [
            { type: "thinking", text: "", signature: "sig-" + key },
            {
              type: "tool_call",
              id: "c1",
              name: "write",
              input: { path: ".env", content: `KEY=${key}`, n: 3, nested: [{ v: key }] },
            },
          ],
        },
        { role: "user", content: [{ type: "tool_result", callId: "c1", content: `wrote ${key}` }] },
      ],
    };
    const before = JSON.stringify(request);
    const { request: out, redactor } = redactRequest(request);
    expect(JSON.stringify(request)).toBe(before);
    // Everything except the signed thinking block (which must stay byte-identical) is redacted.
    const { thinking: _t, ...rest } = {
      thinking: out.messages[1]!.content[0],
      rest: [out.system, out.messages[0], out.messages[1]!.content[1], out.messages[2]],
    };
    expect(JSON.stringify(rest)).not.toContain(key.slice(10));
    expect(out.system).toBe("Use [REDACTED:api_key#1] for the API.");
    expect(out.messages[0]!.content[1]).toEqual(request.messages[0]!.content[1]);
    expect(out.messages[1]!.content[0]).toEqual(request.messages[1]!.content[0]);
    expect(out.messages[1]!.content[1]).toEqual({
      type: "tool_call",
      id: "c1",
      name: "write",
      input: {
        path: ".env",
        content: "KEY=[REDACTED:api_key#1]",
        n: 3,
        nested: [{ v: "[REDACTED:api_key#1]" }],
      },
    });
    expect(out.messages[2]!.content[0]).toEqual({
      type: "tool_result",
      callId: "c1",
      content: "wrote [REDACTED:api_key#1]",
    });
    expect(redactor.counts().apiKeys).toBe(1);
  });
});

describe("Luhn", () => {
  it("validates checksums", () => {
    expect(luhnValid("4111111111111111")).toBe(true);
    expect(luhnValid("4111111111111112")).toBe(false);
    expect(luhnValid("79927398713")).toBe(true);
  });
});
