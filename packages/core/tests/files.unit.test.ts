import { describe, expect, it } from "vitest";
import {
  confirmedImageSchema,
  fileScopeSchema,
  imageObjectRequestSchema,
  imageUploadRequestSchema,
  imageUploadTicketSchema,
  imageVerificationSchema,
  imageVerificationResultSchema,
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
});
