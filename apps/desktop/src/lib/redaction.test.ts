import { MockProvider, collect, textReply } from "@local-chat/providers";
import { describe, expect, it } from "vitest";
import { FAKE_GITHUB_TOKEN as TOKEN } from "../test-support/secrets";
import { withRedaction } from "./providerFactory";
import { countFindings, describeCounts, totalOf } from "./redaction";

const ask = (text: string) => ({
  model: "m",
  messages: [{ role: "user" as const, content: [{ type: "text" as const, text }] }],
});
const sentText = (p: MockProvider) => JSON.stringify(p.requests);

describe("redaction indicator words", () => {
  it("describes counts", () => {
    expect(describeCounts({})).toBe("");
    expect(describeCounts({ apiKeys: 1 })).toBe("1 API key");
    expect(describeCounts({ apiKeys: 2, jwt: 1, cardNumbers: 1 })).toBe(
      "2 API keys, 1 JSON web token and 1 card number",
    );
    expect(totalOf({ apiKeys: 2, tokens: 1 })).toBe(3);
    expect(
      countFindings([{ category: "apiKeys" }, { category: "apiKeys" }, { category: "jwt" }]),
    ).toEqual({
      apiKeys: 2,
      jwt: 1,
    });
  });
});

describe("the redaction backstop on every provider", () => {
  it("redacts any request, even one that skipped the chat's own redaction", async () => {
    const mock = new MockProvider({ scripts: [textReply("ok")] });
    await collect(withRedaction(mock).stream({ ...ask(`key ${TOKEN}`), system: `also ${TOKEN}` }));
    expect(sentText(mock)).not.toContain(TOKEN);
    expect(sentText(mock)).toContain("[REDACTED:api_key#1]");
  });

  it("leaves already redacted text unchanged", async () => {
    const mock = new MockProvider({ scripts: [textReply("ok")] });
    await collect(withRedaction(mock).stream(ask("key [REDACTED:api_key#1]")));
    expect(mock.requests[0]!.messages[0]!.content).toEqual([
      { type: "text", text: "key [REDACTED:api_key#1]" },
    ]);
  });

  it("follows the per-category setting", async () => {
    const mock = new MockProvider({ scripts: [textReply("ok")] });
    await collect(
      withRedaction(mock, { categories: { apiKeys: false } }).stream(ask(`key ${TOKEN}`)),
    );
    expect(sentText(mock)).toContain(TOKEN);
  });

  it("passes models and capabilities through", async () => {
    const mock = new MockProvider();
    const wrapped = withRedaction(mock);
    expect(wrapped.id).toBe("mock");
    expect(wrapped.capabilities("x")).toEqual(mock.capabilities("x"));
    expect(await wrapped.listModels()).toEqual(await mock.listModels());
  });
});
