import { describe, expect, it } from "vitest";
import { isPathModel, modelDisplayName } from "./modelName";

describe("model display names", () => {
  it("shows a model file by its name alone", () => {
    expect(modelDisplayName("/private/tmp/x/models/Ternary-Bonsai-2-9B-PQ2_0.gguf")).toBe(
      "Ternary-Bonsai-2-9B-PQ2_0",
    );
    expect(modelDisplayName("C:\\models\\Bonsai-4B.GGUF")).toBe("Bonsai-4B");
  });

  it("leaves every other id as it is, including ones with a slash", () => {
    for (const id of ["gpt-4.1", "qwen3.5:9b", "meta-llama/Llama-3.1-8B", "hf.co/a/b:Q4_K_M"]) {
      expect(isPathModel(id)).toBe(false);
      expect(modelDisplayName(id)).toBe(id);
    }
  });

  it("keeps a name that would otherwise come out empty", () => {
    expect(modelDisplayName("/models/.gguf")).toBe("/models/.gguf");
  });
});
