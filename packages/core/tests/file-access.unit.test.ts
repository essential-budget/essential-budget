import { describe, expect, it } from "vitest";
import {
  imageObjectInput,
  hostedFileOrigin,
  confirmedImageFor,
  imagePinFor,
  signedImageReadFor,
} from "../src/file-access.js";
const objectId = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const reference = "a".repeat(20);
const now = Date.parse("2026-10-18T00:00:00.000Z");
const image = {
  objectId,
  scope: { kind: "personal" },
  metadata: {
    mimeType: "image/png",
    byteSize: 77,
    sha256: "a".repeat(64),
    width: 3,
    height: 2,
  },
  confirmedAt: new Date(now).toISOString(),
};
const pin = {
  image,
  pinId: other,
  pinExpiresAt: new Date(now + 120000).toISOString(),
};
const reply = (patch: Record<string, unknown> = {}) => ({
  signedURL: `/object/sign/eb-images/${objectId}?token=header.${btoa(
    JSON.stringify({
      url: `eb-images/${objectId}`,
      exp: now / 1000 + 60,
      ...patch,
    }),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")}.signature`,
});

describe("current-object results and pinned signed capability bounds", () => {
  it("rejects caller-selected identity/path and derives only the configured hosted origin", () => {
    expect(imageObjectInput({ objectId })).toEqual({ objectId });
    for (const value of [
      null,
      { objectId, actorId: other },
      { objectId: "../image" },
    ])
      expect(() => imageObjectInput(value)).toThrow("invalid_input");
    expect(hostedFileOrigin(reference)).toBe(
      `https://${reference}.supabase.co`,
    );
    for (const value of [
      null,
      "https://example.invalid",
      reference + ".evil",
      "A".repeat(20),
    ])
      expect(() => hostedFileOrigin(value)).toThrow("invalid_input");
  });
  it("requires confirmed and pinned results for the requested object", () => {
    expect(confirmedImageFor(objectId, image)).toEqual(image);
    expect(imagePinFor(objectId, pin)).toEqual(pin);
    for (const value of [
      null,
      { ...image, confirmedAt: null },
      { ...image, objectId: other },
    ])
      expect(() => confirmedImageFor(objectId, value)).toThrow(
        "file_unavailable",
      );
    for (const value of [
      null,
      { ...pin, pinExpiresAt: null },
      { ...pin, image: { ...image, objectId: other } },
    ])
      expect(() => imagePinFor(objectId, value)).toThrow("file_unavailable");
  });
  it("keeps the exact fixed destination and expiry within the download pin", () => {
    const signed = reply();
    expect(signedImageReadFor(reference, pin, signed, now)).toEqual({
      image,
      url: `https://${reference}.supabase.co/storage/v1${signed.signedURL}`,
      expiresAt: new Date(now + 60000).toISOString(),
    });
    expect(() => signedImageReadFor("foreign", pin, signed, now)).toThrow(
      "invalid_input",
    );
    expect(() => signedImageReadFor(reference, null, signed, now)).toThrow(
      "file_unavailable",
    );
    expect(() => signedImageReadFor(reference, pin, null, now)).toThrow(
      "file_unavailable",
    );
    expect(() =>
      signedImageReadFor(
        reference,
        { ...pin, pinExpiresAt: new Date(now + 59000).toISOString() },
        signed,
        now,
      ),
    ).toThrow("file_unavailable");
  });
  it("refuses malformed, foreign, expired and unbounded provider capabilities", () => {
    const path = `/object/sign/eb-images/${objectId}?token=`;
    for (const signedURL of [
      "https://example.invalid/redirect",
      path + "bad",
      path + "a.a.a",
      path + "a." + btoa("not-json").replaceAll("=", "") + ".c",
      reply().signedURL + "&redirect=elsewhere",
      reply().signedURL.replace(objectId, other),
    ])
      expect(() =>
        signedImageReadFor(reference, pin, { signedURL }, now),
      ).toThrow("file_unavailable");
    for (const patch of [
      { url: `eb-images/${other}` },
      { exp: now / 1000 },
      { exp: now / 1000 + 61 },
      { exp: 1.5 },
      { exp: null },
      { url: null },
    ])
      expect(() =>
        signedImageReadFor(reference, pin, reply(patch), now),
      ).toThrow("file_unavailable");
    for (const clock of [NaN, Infinity, now + 0.5, -1])
      expect(() => signedImageReadFor(reference, pin, reply(), clock)).toThrow(
        "file_unavailable",
      );
  });
});
