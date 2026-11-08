import { describe, expect, it } from "vitest";
import {
  confirmedImageSchema,
  fileScopeSchema,
  imageObjectRequestSchema,
  imageUploadAllowedSchema,
  imageCleanupReconciliationSchema,
  imageUploadRequestSchema,
  imageUploadTicketSchema,
  imageVerificationSchema,
  imageVerificationResultSchema,
  imageDownloadPinSchema,
  imageRetirementResultSchema,
  imageCleanupClaimsSchema,
  imageCleanupFinishSchema,
  imageCleanupAcknowledgementSchema,
} from "../src/files.js";

const id = "00000000-0000-4000-8000-000000000001";
const metadata = {
  mimeType: "image/png",
  byteSize: 77,
  sha256: "a".repeat(64),
  width: 3,
  height: 2,
};
const scope = { kind: "personal" };
const instant = "2026-10-18T00:00:00.000Z";

describe("image intents and confirmed immutable file contracts", () => {
  it("separates implicit personal ownership from explicit budget scope", () => {
    expect(fileScopeSchema.parse(scope)).toEqual(scope);
    expect(fileScopeSchema.parse({ kind: "budget", budgetId: id })).toEqual({
      kind: "budget",
      budgetId: id,
    });
    for (const value of [
      { ...scope, ownerId: id },
      { ...scope, budgetId: id },
      { kind: "budget" },
      { kind: "budget", budgetId: null },
      { kind: "instance" },
      null,
    ])
      expect(fileScopeSchema.safeParse(value).success).toBe(false);
  });

  it("requires an explicit request and complete metadata without client authority", () => {
    const request = { requestId: id, scope, metadata };
    expect(imageUploadRequestSchema.parse(request)).toEqual(request);
    for (const patch of [
      { requestId: undefined },
      { actorId: id },
      { objectId: id },
      { path: "other/image.png" },
      { verified: true },
      { metadata: { ...metadata, byteSize: 0.5 } },
      { metadata: { ...metadata, width: 16384, height: 16384 } },
      { metadata: { ...metadata, kind: "document" } },
    ])
      expect(
        imageUploadRequestSchema.safeParse({ ...request, ...patch }).success,
      ).toBe(false);
    expect(imageObjectRequestSchema.parse({ objectId: id })).toEqual({
      objectId: id,
    });
    for (const patch of [
      { actorId: id },
      { confirmedAt: instant },
      { objectId: "image.png" },
    ])
      expect(
        imageObjectRequestSchema.safeParse({ objectId: id, ...patch }).success,
      ).toBe(false);
  });

  it("keeps verification, expiring upload intents and confirmed results distinct", () => {
    const verification = { objectId: id, metadata };
    expect(imageVerificationSchema.parse(verification)).toEqual(verification);
    expect(imageVerificationResultSchema.parse(true)).toBe(true);
    for (const value of [false, null, "true", { verified: true }])
      expect(imageVerificationResultSchema.safeParse(value).success).toBe(
        false,
      );
    expect(
      imageVerificationSchema.safeParse({ ...verification, verified: true })
        .success,
    ).toBe(false);
    const image = { objectId: id, scope, metadata };
    const ticket = { ...image, expiresAt: instant };
    const confirmed = { ...image, confirmedAt: instant };
    expect(imageUploadTicketSchema.parse(ticket)).toEqual(ticket);
    expect(confirmedImageSchema.parse(confirmed)).toEqual(confirmed);
    expect(imageUploadTicketSchema.safeParse(confirmed).success).toBe(false);
    expect(confirmedImageSchema.safeParse(ticket).success).toBe(false);
    for (const patch of [
      { confirmedAt: null },
      { confirmedAt: "2026-10-18" },
      { url: "https://example.invalid/file" },
    ])
      expect(
        confirmedImageSchema.safeParse({ ...confirmed, ...patch }).success,
      ).toBe(false);
  });

  it("bounds download protection and cleanup capabilities without caller-owned authority", () => {
    const image = { objectId: id, scope, metadata, confirmedAt: instant };
    const pin = { image, pinId: id, pinExpiresAt: instant };
    expect(imageDownloadPinSchema.parse(pin)).toEqual(pin);
    for (const patch of [
      { image: { ...image, confirmedAt: null } },
      { pinExpiresAt: "2026-10-18" },
      { url: "https://example.invalid/image" },
      { actorId: id },
    ])
      expect(
        imageDownloadPinSchema.safeParse({ ...pin, ...patch }).success,
      ).toBe(false);
    expect(imageRetirementResultSchema.parse(true)).toBe(true);
    expect(imageRetirementResultSchema.safeParse(false).success).toBe(false);
    const claim = { objectId: id, claimId: id };
    expect(imageCleanupClaimsSchema.parse([claim])).toEqual([claim]);
    expect(
      imageCleanupClaimsSchema.parse(Array.from({ length: 20 }, () => claim)),
    ).toHaveLength(20);
    expect(
      imageCleanupClaimsSchema.safeParse(
        Array.from({ length: 21 }, () => claim),
      ).success,
    ).toBe(false);
    for (const result of ["deleted", "retry"])
      expect(imageCleanupFinishSchema.parse({ ...claim, result })).toEqual({
        ...claim,
        result,
      });
    for (const patch of [
      { claimId: null },
      { result: null },
      { result: "error details" },
      { actorId: id },
    ])
      expect(
        imageCleanupFinishSchema.safeParse({
          ...claim,
          result: "deleted",
          ...patch,
        }).success,
      ).toBe(false);
    for (const value of [true, false])
      expect(imageCleanupAcknowledgementSchema.parse(value)).toBe(value);
    expect(imageCleanupAcknowledgementSchema.safeParse(null).success).toBe(
      false,
    );
  });
  it("requires exact authorization booleans and bounded reconciliation counts", () => {
    for (const value of [true, false])
      expect(imageUploadAllowedSchema.parse(value)).toBe(value);
    for (const value of [null, 1, "true"])
      expect(imageUploadAllowedSchema.safeParse(value).success).toBe(false);
    for (const value of [0, 20])
      expect(imageCleanupReconciliationSchema.parse(value)).toBe(value);
    for (const value of [-1, 21, 0.5, null, "1"])
      expect(imageCleanupReconciliationSchema.safeParse(value).success).toBe(
        false,
      );
  });
});
