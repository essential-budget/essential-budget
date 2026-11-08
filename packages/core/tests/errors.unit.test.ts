import { describe, expect, it } from "vitest";
import {
  platformError,
  platformErrorSchema,
  errorTranslationKey,
} from "../src/errors.js";
import { domainErrorCodeSchema, DomainError } from "../src/primitives.js";
import { errorsEn, errorsEs } from "../src/catalogs.js";
import { catalogIssues, UiError } from "../src/localization.js";

const requestId = "00000000-0000-4000-8000-000000000001";
describe("translated platform error envelopes", () => {
  it("selects only validated catalog keys from typed local or platform errors", () => {
    expect(errorTranslationKey(new DomainError("denied"))).toBe("denied");
    expect(errorTranslationKey(new UiError("preferences_save"))).toBe(
      "preferences_save",
    );
    expect(errorTranslationKey(platformError("version_conflict"))).toBe(
      "version_conflict",
    );
    for (const value of [
      null,
      new Error("private"),
      { code: "denied" },
      { ...platformError("denied"), parameters: { secret: "private" } },
      { ...platformError("denied"), details: "private" },
      Object.assign(new DomainError("denied"), { code: "private" }),
    ])
      expect(errorTranslationKey(value)).toBe("unexpected");
  });
  it("has complete typed English and Spanish messages for every code", () => {
    expect(catalogIssues(errorsEn, errorsEs)).toEqual([]);
    for (const code of domainErrorCodeSchema.options) {
      expect(errorsEn[code].length).toBeGreaterThan(0);
      expect(errorsEs[code].length).toBeGreaterThan(0);
      expect(platformError(code, requestId)).toEqual({
        code,
        parameters: {},
        retryable: ["retry_later", "image_unverified", "file_in_use"].includes(
          code,
        ),
        requestId,
      });
    }
  });
  it("omits absent correlation and refuses ambiguous outcomes as retryable", () => {
    expect(platformError("transport_outcome_unknown")).toEqual({
      code: "transport_outcome_unknown",
      parameters: {},
      retryable: false,
    });
    expect(
      platformErrorSchema.safeParse({
        code: "transport_outcome_unknown",
        parameters: {},
        retryable: true,
      }).success,
    ).toBe(false);
    expect(
      platformErrorSchema.safeParse({
        code: "retry_later",
        parameters: {},
        retryable: false,
      }).success,
    ).toBe(false);
  });
  it("rejects diagnostic fields, arbitrary interpolation and invalid correlation", () => {
    const base = platformError("denied");
    for (const patch of [
      { parameters: { value: "private" } },
      { parameters: null },
      { message: "private" },
      { details: "private" },
      { hint: "private" },
      { entity: { id: requestId } },
      { code: "unreviewed" },
      { requestId: "private diagnostic" },
      { requestId: null },
      { retryable: "false" },
    ])
      expect(platformErrorSchema.safeParse({ ...base, ...patch }).success).toBe(
        false,
      );
    expect(() => platformError("denied", "invalid")).toThrow();
  });
});
