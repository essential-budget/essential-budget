import { describe, expect, it } from "vitest";
import {
  personalSecretRequestSchema,
  personalSecretStatusSchema,
  personalSecretAuthorizationRequestSchema,
  personalSecretAuthorizationSchema,
  personalSecretConsumeSchema,
  personalSecretStoreSchema,
} from "../src/personal-secrets.js";

const authorizationId = "00000000-0000-4000-8000-000000000001";
const instant = "2026-01-01T00:00:00.000Z";
describe("personal credential boundaries", () => {
  it("exposes only consistent status without secret material or owner selectors", () => {
    for (const provider of ["openai", "anthropic", "gemini"]) {
      expect(personalSecretRequestSchema.parse({ provider })).toEqual({
        provider,
      });
      for (const configured of [true, false]) {
        const status = {
          provider,
          configured,
          updatedAt: configured ? instant : null,
        };
        expect(personalSecretStatusSchema.parse(status)).toEqual(status);
        expect(
          personalSecretStatusSchema.safeParse({
            ...status,
            configured: !configured,
          }).success,
        ).toBe(false);
      }
    }
    for (const input of [
      null,
      {},
      { provider: "ollama" },
      { provider: "openai", actorId: authorizationId },
      { provider: "openai", budgetId: authorizationId },
    ])
      expect(personalSecretRequestSchema.safeParse(input).success).toBe(false);
    for (const field of ["value", "vaultId", "ownerId"])
      expect(
        personalSecretStatusSchema.safeParse({
          provider: "openai",
          configured: true,
          updatedAt: instant,
          [field]: "synthetic",
        }).success,
      ).toBe(false);
  });
  it("binds the one-use authorization to a named provider and operation", () => {
    for (const operation of ["store", "remove", "use"]) {
      const request = { provider: "openai", operation };
      expect(personalSecretAuthorizationRequestSchema.parse(request)).toEqual(
        request,
      );
      const response = { ...request, authorizationId, expiresAt: instant };
      expect(personalSecretAuthorizationSchema.parse(response)).toEqual(
        response,
      );
    }
    for (const patch of [
      { operation: "read" },
      { provider: "unknown" },
      { actorId: authorizationId },
      { authorizationId: "../secret" },
      { expiresAt: "2026-01-01" },
    ])
      expect(
        personalSecretAuthorizationSchema.safeParse({
          provider: "openai",
          operation: "use",
          authorizationId,
          expiresAt: instant,
          ...patch,
        }).success,
      ).toBe(false);
    expect(personalSecretConsumeSchema.parse({ authorizationId })).toEqual({
      authorizationId,
    });
    expect(
      personalSecretConsumeSchema.safeParse({
        authorizationId,
        provider: "openai",
      }).success,
    ).toBe(false);
  });
  it("keeps opaque values exact and rejects invalid bytes, excessive size and forged ownership", () => {
    for (const value of ["!", "synthetic-'\\-~", "x".repeat(8192)])
      expect(
        personalSecretStoreSchema.parse({ authorizationId, value }),
      ).toEqual({ authorizationId, value });
    for (const value of [
      "",
      "x".repeat(8193),
      "a b",
      "a\n",
      "\ra",
      "a\t",
      "a\0",
      "é",
      "\x7f",
      null,
      12,
    ])
      expect(
        personalSecretStoreSchema.safeParse({ authorizationId, value }).success,
      ).toBe(false);
    expect(
      personalSecretStoreSchema.safeParse({
        authorizationId,
        value: "synthetic",
        actorId: authorizationId,
      }).success,
    ).toBe(false);
  });
});
