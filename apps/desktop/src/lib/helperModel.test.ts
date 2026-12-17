import type { Provider } from "@local-chat/providers";
import { describe, expect, it, vi } from "vitest";
import { helperProvider, pickHelperModel } from "./helperModel";

const providers = [
  { id: "a", label: "Local", preset: "generic", defaultModel: "big" },
  { id: "b", label: "Cloud", preset: "openai", defaultModel: "gpt-small" },
];
const redaction = { apiKeys: true, tokens: true, jwt: true, privateKeys: true, cardNumbers: true };

describe("the helper model setting", () => {
  it("is none until one is chosen", () => {
    expect(pickHelperModel({ providers })).toBeNull();
    expect(pickHelperModel({ providers, helperModel: null })).toBeNull();
  });

  it("picks the provider and the model chosen for it", () => {
    expect(
      pickHelperModel({ providers, helperModel: { providerId: "b", model: " tiny " } }),
    ).toEqual({
      config: providers[1],
      model: "tiny",
    });
  });

  it("takes the provider's default model when none was chosen", () => {
    expect(pickHelperModel({ providers, helperModel: { providerId: "b", model: "" } })?.model).toBe(
      "gpt-small",
    );
  });

  it("is none when the provider was removed or there is no model at all", () => {
    expect(
      pickHelperModel({ providers, helperModel: { providerId: "gone", model: "x" } }),
    ).toBeNull();
    expect(
      pickHelperModel({
        providers: [{ id: "c", label: "C", preset: "generic" }],
        helperModel: { providerId: "c", model: " " },
      }),
    ).toBeNull();
  });

  it("builds a provider with the redaction settings, or none when it can't be built", () => {
    const built = { id: "x" } as unknown as Provider;
    const make = vi.fn(() => built);
    const out = helperProvider(
      { providers, redaction, helperModel: { providerId: "b", model: "tiny" } },
      make,
    );
    expect(out).toEqual({ provider: built, model: "tiny" });
    expect(make).toHaveBeenCalledWith(
      providers[1],
      undefined,
      { categories: redaction },
      { purpose: "helper" },
    );
    expect(
      helperProvider(
        { providers, redaction, helperModel: { providerId: "b", model: "tiny" } },
        () => {
          throw new Error("no key");
        },
      ),
    ).toBeNull();
    expect(helperProvider({ providers, redaction }, make)).toBeNull();
  });
});
