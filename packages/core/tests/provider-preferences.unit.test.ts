import { describe, expect, it } from "vitest";
import {
  aiProviderSchema,
  requireSavedProviderPreferences,
} from "../src/provider-preferences.js";

describe("retained personal provider choices", () => {
  it("preserves each provider and capability-role choice without inferring availability or supplying defaults", () => {
    const values: unknown[] = [
      {},
      { version: 1 },
      { version: 1, models: {} },
      {
        version: 1,
        selectedProvider: "ollama",
        models: {
          openai: { structured: "synthetic-text/v1" },
          anthropic: { vision: "synthetic-vision:latest" },
          gemini: { imageGeneration: "synthetic-image@revision" },
          ollama: {},
        },
      },
      ...aiProviderSchema.options.flatMap((selectedProvider) => [
        { version: 1, selectedProvider },
        { version: 1, models: { [selectedProvider]: {} } },
        {
          version: 1,
          selectedProvider,
          models: {
            [selectedProvider]: {
              structured: "synthetic/Model:v1",
              vision: "synthetic-vision",
              imageGeneration: "synthetic-image",
            },
          },
        },
      ]),
      { version: 1, models: { ollama: { structured: "s".repeat(8193) } } },
    ];
    for (const input of values) {
      const before = JSON.stringify(input);
      expect(requireSavedProviderPreferences(input)).toEqual(input);
      expect(requireSavedProviderPreferences(input)).not.toBe(input);
      expect(JSON.stringify(input)).toBe(before);
    }
  });
  it.each(
    [
      null,
      [],
      { selectedProvider: "ollama" },
      { version: 0 },
      { version: "1" },
      { version: 1, selectedProvider: null },
      { version: 1, selectedProvider: "unknown" },
      { version: 1, selectedProvider: "OpenAI" },
      { version: 1, models: null },
      { version: 1, models: [] },
      { version: 1, models: { unknown: {} } },
      { version: 1, models: { ollama: null } },
      { version: 1, models: { ollama: "synthetic" } },
      ...[
        "",
        " ",
        " synthetic",
        "synthetic ",
        "synthetic model",
        "synthetic\nmodel",
        "synthetic\n",
        "synthetic\r",
        "synthetic\r\n",
        "synthetic\tmodel",
        "synthetic\0model",
        "synthetic\u007fmodel",
        "synthetic\u0085model",
        "synthetic\u00a0model",
        "synthetic\ufeffmodel",
        "synthetic模型",
        "synthetic\ud800",
        null,
        1,
        false,
      ].map((structured) => ({
        version: 1,
        models: { ollama: { structured } },
      })),
      ...[
        "apiKey",
        "secret",
        "secretRef",
        "ownerId",
        "endpoint",
        "baseUrl",
        "headers",
        "capabilities",
        "configured",
        "verifiedAt",
        "enabled",
      ].flatMap((key) => [
        { version: 1, [key]: "synthetic" },
        { version: 1, models: { ollama: { [key]: "synthetic" } } },
      ]),
      {
        version: 1,
        models: {
          openai: { structured: { model: "synthetic", apiKey: "synthetic" } },
        },
      },
      { version: 1, models: { gemini: { vision: ["synthetic"] } } },
      { version: 1, models: { anthropic: { imageGeneration: null } } },
    ].map((input) => ({ input })),
  )("rejects malformed or authority-bearing choices %#", ({ input }) => {
    expect(() => requireSavedProviderPreferences(input)).toThrow(
      "invalid_input",
    );
  });
});
