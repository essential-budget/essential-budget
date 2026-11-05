import { describe, expect, it } from "vitest";
import {
  imageObjectInput,
  hostedFileOrigin,
  confirmedImageFor,
  imagePinFor,
  signedImageReadFor,
  personalImageReadFor,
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

describe("captured personal image capabilities", () => {
  const expected = { objectId, metadata: image.metadata };
  const received = () => signedImageReadFor(reference, pin, reply(), now);
  it("binds the exact captured personal image, token destination and expiry without changing input", () => {
    const input = received(),
      before = structuredClone(input),
      result = personalImageReadFor(reference, expected, input, now);
    expect(result).toEqual(input);
    expect(input).toEqual(before);
    expect(result.image).not.toBe(input.image);
    expect(personalImageReadFor(reference, expected, input, now + 1)).toEqual(
      input,
    );
  });
  it("refuses budget, foreign, unconfirmed and metadata-mismatched images", () => {
    const input = received();
    for (const changed of [
      null,
      { ...input, image: null },
      { ...input, image: { ...image, objectId: other } },
      {
        ...input,
        image: { ...image, scope: { kind: "budget", budgetId: other } },
      },
      { ...input, image: { ...image, confirmedAt: null } },
    ])
      expect(() =>
        personalImageReadFor(reference, expected, changed, now),
      ).toThrow("file_unavailable");
    for (const metadata of [
      { ...image.metadata, byteSize: 78 },
      { ...image.metadata, sha256: "b".repeat(64) },
      { ...image.metadata, mimeType: "image/jpeg" },
      { ...image.metadata, width: 4 },
      { ...image.metadata, height: 3 },
    ])
      expect(() =>
        personalImageReadFor(
          reference,
          expected,
          { ...input, image: { ...image, metadata } },
          now,
        ),
      ).toThrow("file_unavailable");
    expect(() =>
      personalImageReadFor(
        reference,
        { ...expected, actorId: other },
        input,
        now,
      ),
    ).toThrow("file_unavailable");
  });
  it("rejects alternate origins, credentials, paths, token modifiers and malformed replies", () => {
    const input = received();
    for (const url of [
      input.url.replace(reference, "b".repeat(20)),
      input.url.replace("https:", "http:"),
      input.url.replace("https://", "https://token@"),
      input.url.replace(".supabase.co", ".supabase.co.evil.invalid"),
      input.url.replace("/storage/v1", "/storage/v10"),
      input.url.replace("/object/sign/", "/object/sign/../sign/"),
      input.url.replace(objectId, other),
      input.url.replace("?token=", "?download=x&token="),
      input.url + "#fragment",
      input.url + "&redirect=foreign",
      input.url.replace(objectId, "%2F" + objectId),
    ])
      expect(() =>
        personalImageReadFor(reference, expected, { ...input, url }, now),
      ).toThrow("file_unavailable");
    expect(() => personalImageReadFor("bad", expected, input, now)).toThrow(
      "invalid_input",
    );
  });
  it("requires exact response/token expiry and refuses expired or unbounded clocks", () => {
    const input = received();
    for (const expiresAt of [
      new Date(now + 59000).toISOString(),
      new Date(now + 61000).toISOString(),
      "bad",
    ])
      expect(() =>
        personalImageReadFor(reference, expected, { ...input, expiresAt }, now),
      ).toThrow("file_unavailable");
    for (const clock of [now + 60000, now - 1000, NaN, Infinity, -1, now + 0.5])
      expect(() =>
        personalImageReadFor(reference, expected, input, clock),
      ).toThrow("file_unavailable");
  });
});
