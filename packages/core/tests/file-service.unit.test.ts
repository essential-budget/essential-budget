import { describe, expect, it } from "vitest";
import { DomainError } from "../src/primitives.js";
import {
  imageServiceRequest,
  imageCleanupResultSchema,
  fileServiceErrorSchema,
  fileServiceFailure,
} from "../src/file-service.js";
const objectId = "00000000-0000-4000-8000-000000000001";
describe("image service request and sanitized error contracts", () => {
  it("limits current-user operations to an exact image identity", () => {
    for (const operation of ["confirm", "read"])
      expect(imageServiceRequest({ operation, objectId })).toEqual({
        operation,
        objectId,
      });
    for (const value of [
      null,
      { operation: "cleanup", objectId },
      { operation: "read", objectId, actorId: objectId },
      { operation: "confirm", objectId: "../file" },
    ])
      expect(() => imageServiceRequest(value)).toThrow("invalid_input");
  });
  it("counts only bounded claims and acknowledged results", () => {
    expect(
      imageCleanupResultSchema.parse({ claimed: 20, removed: 19, retrying: 1 }),
    ).toEqual({ claimed: 20, removed: 19, retrying: 1 });
    expect(
      imageCleanupResultSchema.parse({ claimed: 0, removed: 0, retrying: 0 }),
    ).toEqual({ claimed: 0, removed: 0, retrying: 0 });
    for (const value of [
      { claimed: 1, removed: 1, retrying: 1 },
      { claimed: 21, removed: 0, retrying: 0 },
      { claimed: 0, removed: -1, retrying: 0 },
    ])
      expect(imageCleanupResultSchema.safeParse(value).success).toBe(false);
  });
  it("preserves stable status/retry categories without arbitrary error parameters", () => {
    for (const [code, status, retryable] of [
      ["unauthenticated", 401, false],
      ["denied", 403, false],
      ["image_size", 413, false],
      ["capability_unavailable", 503, false],
      ["retry_later", 503, true],
      ["transport_outcome_unknown", 503, false],
      ["invalid_input", 400, false],
      ["file_in_use", 400, true],
      ["image_unverified", 400, true],
    ] as const)
      expect(fileServiceFailure(new DomainError(code))).toEqual({
        status,
        body: { code, parameters: {}, retryable },
      });
    for (const error of [
      null,
      new Error("private response body"),
      { code: "denied", message: "private" },
    ])
      expect(fileServiceFailure(error)).toEqual({
        status: 503,
        body: { code: "retry_later", parameters: {}, retryable: true },
      });
    expect(
      fileServiceErrorSchema.safeParse({
        code: "denied",
        parameters: { secret: "private" },
        retryable: false,
      }).success,
    ).toBe(false);
  });
});
