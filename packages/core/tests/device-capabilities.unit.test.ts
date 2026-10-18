import { describe, expect, it } from "vitest";
import {
  fileSelectionPurposeSchema,
  fileSelectionRequestSchema,
  fileSelectionGrantSchema,
  fileSelectionResultSchema,
  fileGrantRequestSchema,
  selectedImageImportSchema,
} from "../src/file-dialogs.js";
import {
  notificationPermissionSchema,
  notificationDeliveryRequestSchema,
  notificationDeliveryResultSchema,
} from "../src/notification-capability.js";

const id = "00000000-0000-4000-8000-000000000001";
describe("scoped device capability contracts", () => {
  it("returns opaque selections or explicit cancellation without filesystem paths", () => {
    expect(fileSelectionResultSchema.parse({ state: "cancelled" })).toEqual({
      state: "cancelled",
    });
    for (const purpose of fileSelectionPurposeSchema.options) {
      expect(fileSelectionRequestSchema.parse({ purpose })).toEqual({
        purpose,
      });
      const grant = { id, purpose, displayName: "Copia familiar.age" };
      expect(fileSelectionGrantSchema.parse(grant)).toEqual(grant);
      expect(
        fileSelectionResultSchema.parse({ state: "selected", grant }),
      ).toEqual({ state: "selected", grant });
    }
    expect(fileGrantRequestSchema.parse({ grantId: id })).toEqual({
      grantId: id,
    });
    expect(
      selectedImageImportSchema.parse({
        grantId: id,
        requestId: id,
        scope: { kind: "personal" },
      }).grantId,
    ).toBe(id);
    expect(
      selectedImageImportSchema.safeParse({
        grantId: id,
        requestId: id,
        scope: { kind: "personal", ownerId: id },
      }).success,
    ).toBe(false);
  });
  it("rejects traversal names, controls, unknown purposes and forged native selectors", () => {
    const grant = { id, purpose: "image-import", displayName: "Synthetic.png" };
    for (const displayName of [
      "",
      ".",
      "..",
      "../private",
      "folder/file",
      "folder\\file",
      "line\nname",
      "nul\0name",
      "bad\ud800name",
      "x".repeat(256),
    ])
      expect(
        fileSelectionGrantSchema.safeParse({ ...grant, displayName }).success,
      ).toBe(false);
    for (const input of [
      { ...grant, id: "invalid" },
      { ...grant, purpose: "any-path" },
      { ...grant, path: "private" },
      { ...grant, ownerId: id },
    ])
      expect(fileSelectionGrantSchema.safeParse(input).success).toBe(false);
    expect(
      fileSelectionRequestSchema.safeParse({
        purpose: "image-import",
        directory: "private",
      }).success,
    ).toBe(false);
    expect(
      fileSelectionResultSchema.safeParse({ state: "cancelled", grant })
        .success,
    ).toBe(false);
    expect(
      fileSelectionResultSchema.safeParse({ state: "selected" }).success,
    ).toBe(false);
    expect(
      fileGrantRequestSchema.safeParse({ grantId: id, path: "private" })
        .success,
    ).toBe(false);
  });
  it("distinguishes permission states and correlates delivery without accepting message contents", () => {
    for (const value of notificationPermissionSchema.options)
      expect(notificationPermissionSchema.parse(value)).toBe(value);
    expect(notificationPermissionSchema.safeParse("unknown").success).toBe(
      false,
    );
    const request = { requestId: id, notificationId: id };
    expect(notificationDeliveryRequestSchema.parse(request)).toEqual(request);
    for (const patch of [
      { requestId: "invalid" },
      { notificationId: "invalid" },
      { recipientId: id },
      { title: "Private" },
      { body: "Private" },
      { url: "https://example.invalid" },
    ])
      expect(
        notificationDeliveryRequestSchema.safeParse({ ...request, ...patch })
          .success,
      ).toBe(false);
    for (const state of ["accepted", "already-accepted", "skipped"])
      expect(
        notificationDeliveryResultSchema.parse({ requestId: id, state }).state,
      ).toBe(state);
    for (const input of [
      { requestId: id, state: "displayed" },
      { requestId: "invalid", state: "accepted" },
      { requestId: id, state: "accepted", token: "private" },
    ])
      expect(notificationDeliveryResultSchema.safeParse(input).success).toBe(
        false,
      );
  });
});
