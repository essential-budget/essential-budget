import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  confirmStoredImage,
  readSignedImage,
  cleanImages,
} from "../src/server/image-operations.js";
import { initializeImageValidator } from "../src/server/image-validation.js";
const require = createRequire(import.meta.url);
const objectId = "00000000-0000-4000-8000-000000000001";
const claimId = "00000000-0000-4000-8000-000000000002";
const otherId = "00000000-0000-4000-8000-000000000003";
const now = Date.parse("2026-10-18T00:00:00.000Z");
const bytes = new Uint8Array(
  readFileSync(new URL("./fixtures/images/rgb.png", import.meta.url)),
);
const image = {
  objectId,
  scope: { kind: "personal" },
  metadata: {
    mimeType: "image/png",
    byteSize: 77,
    sha256: "c3d0dfce5462e113b7caef52a39edfd53de96910ceb76c8a02c43081fbb06036",
    width: 3,
    height: 2,
  },
  confirmedAt: new Date(now).toISOString(),
};
const pin = {
  image,
  pinId: claimId,
  pinExpiresAt: new Date(now + 120000).toISOString(),
};
const signed = {
  signedURL: `/object/sign/eb-images/${objectId}?token=a.${btoa(JSON.stringify({ url: `eb-images/${objectId}`, exp: now / 1000 + 60 })).replaceAll("=", "")}.c`,
};
function confirmation() {
  return {
    currentUser: {
      uploadAllowed: vi.fn<() => Promise<unknown>>().mockResolvedValue(true),
      confirm: vi.fn<() => Promise<unknown>>().mockResolvedValue(image),
    },
    storage: {
      download: vi.fn().mockResolvedValue({ bytes, mimeType: "image/png" }),
    },
    attest: vi.fn<() => Promise<unknown>>().mockResolvedValue(true),
  };
}
function reading() {
  return {
    currentUser: {
      pin: vi.fn<() => Promise<unknown>>().mockResolvedValue(pin),
      read: vi.fn<() => Promise<unknown>>().mockResolvedValue(image),
    },
    sign: vi.fn<() => Promise<unknown>>().mockResolvedValue(signed),
    projectReference: "a".repeat(20),
    now: vi.fn().mockReturnValue(now),
  };
}
function cleanup() {
  return {
    reconcile: vi.fn<() => Promise<unknown>>().mockResolvedValue(1),
    claim: vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValue([{ objectId, claimId }]),
    remove: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    finish: vi.fn<() => Promise<unknown>>().mockResolvedValue(true),
  };
}
beforeAll(async () =>
  initializeImageValidator(
    readFileSync(require.resolve("@imagemagick/magick-wasm/magick.wasm")),
  ),
);
describe("trusted image operation orchestration", () => {
  it("decodes actual bytes before service attestation and current-user confirmation", async () => {
    const ports = confirmation();
    await expect(confirmStoredImage({ objectId }, ports)).resolves.toEqual(
      image,
    );
    expect(ports.currentUser.uploadAllowed).toHaveBeenCalledWith(objectId);
    expect(ports.storage.download).toHaveBeenCalledWith(objectId);
    const actual = ports.attest.mock.calls[0];
    expect(actual).toEqual([
      {
        objectId,
        metadata: {
          ...image.metadata,
          sha256:
            "c3d0dfce5462e113b7caef52a39edfd53de96910ceb76c8a02c43081fbb06036",
        },
      },
    ]);
    expect(ports.attest.mock.invocationCallOrder[0]).toBeLessThan(
      ports.currentUser.confirm.mock.invocationCallOrder[0]!,
    );
    expect(ports.currentUser.confirm).toHaveBeenCalledWith({ objectId });
  });
  it("refuses forged input, unknown permission results and unauthorized download before privileged work", async () => {
    const ports = confirmation();
    await expect(
      confirmStoredImage({ objectId, actorId: otherId }, ports),
    ).rejects.toThrow("invalid_input");
    expect(ports.currentUser.uploadAllowed).not.toHaveBeenCalled();
    ports.currentUser.uploadAllowed.mockResolvedValue("true");
    await expect(confirmStoredImage({ objectId }, ports)).rejects.toThrow(
      "file_unavailable",
    );
    ports.currentUser.uploadAllowed.mockRejectedValue(new Error("denied"));
    await expect(confirmStoredImage({ objectId }, ports)).rejects.toThrow(
      "denied",
    );
    expect(ports.storage.download).not.toHaveBeenCalled();
    expect(ports.attest).not.toHaveBeenCalled();
  });
  it("replays only through a current authorized committed confirmation", async () => {
    const ports = confirmation();
    ports.currentUser.uploadAllowed.mockResolvedValue(false);
    await expect(confirmStoredImage({ objectId }, ports)).resolves.toEqual(
      image,
    );
    expect(ports.storage.download).not.toHaveBeenCalled();
    expect(ports.attest).not.toHaveBeenCalled();
    ports.currentUser.confirm.mockRejectedValue(new Error("denied"));
    await expect(confirmStoredImage({ objectId }, ports)).rejects.toThrow(
      "denied",
    );
  });
  it("cannot attest corrupt bytes or confirm after a download failure", async () => {
    const ports = confirmation();
    ports.storage.download.mockResolvedValue({
      bytes: new Uint8Array([1, 2]),
      mimeType: "image/png",
    });
    await expect(confirmStoredImage({ objectId }, ports)).rejects.toThrow(
      "invalid_image",
    );
    ports.storage.download.mockRejectedValue(new Error("unavailable"));
    await expect(confirmStoredImage({ objectId }, ports)).rejects.toThrow(
      "unavailable",
    );
    expect(ports.attest).not.toHaveBeenCalled();
    expect(ports.currentUser.confirm).not.toHaveBeenCalled();
  });
  it("recovers uncertain attestation only from an authorized committed reply", async () => {
    const ports = confirmation();
    const unknown = new Error("transport outcome unknown");
    ports.attest.mockRejectedValue(unknown);
    await expect(confirmStoredImage({ objectId }, ports)).resolves.toEqual(
      image,
    );
    ports.currentUser.confirm.mockRejectedValue(new Error("denied"));
    await expect(confirmStoredImage({ objectId }, ports)).rejects.toBe(unknown);
    ports.attest.mockResolvedValue(false);
    ports.currentUser.confirm.mockResolvedValue({
      ...image,
      objectId: otherId,
    });
    await expect(confirmStoredImage({ objectId }, ports)).rejects.toThrow();
  });
  it("pins before signing and rechecks current permission before delivering the capability", async () => {
    const ports = reading();
    const result = await readSignedImage({ objectId }, ports);
    expect(result.image).toEqual(image);
    expect(result.expiresAt).toBe("2026-10-18T00:01:00.000Z");
    expect(ports.sign).toHaveBeenCalledWith(objectId, 60);
    expect(ports.currentUser.pin.mock.invocationCallOrder[0]).toBeLessThan(
      ports.sign.mock.invocationCallOrder[0]!,
    );
    expect(ports.sign.mock.invocationCallOrder[0]).toBeLessThan(
      ports.currentUser.read.mock.invocationCallOrder[0]!,
    );
    expect(ports.currentUser.read).toHaveBeenCalledWith({ objectId });
  });
  it("refuses new signing on a denied pin or a mismatched pinned identity", async () => {
    const ports = reading();
    ports.currentUser.pin.mockRejectedValue(new Error("denied"));
    await expect(readSignedImage({ objectId }, ports)).rejects.toThrow(
      "denied",
    );
    ports.currentUser.pin.mockResolvedValue({
      ...pin,
      image: { ...image, objectId: otherId },
    });
    await expect(readSignedImage({ objectId }, ports)).rejects.toThrow(
      "file_unavailable",
    );
    expect(ports.sign).not.toHaveBeenCalled();
  });
  it("withholds malformed capabilities and delayed delivery across revocation or expiry", async () => {
    const ports = reading();
    ports.sign.mockResolvedValue({ signedURL: "https://example.invalid/" });
    await expect(readSignedImage({ objectId }, ports)).rejects.toThrow(
      "file_unavailable",
    );
    expect(ports.currentUser.read).not.toHaveBeenCalled();
    ports.sign.mockResolvedValue(signed);
    ports.currentUser.read.mockRejectedValue(new Error("denied"));
    await expect(readSignedImage({ objectId }, ports)).rejects.toThrow(
      "denied",
    );
    ports.currentUser.read.mockResolvedValue(image);
    ports.now.mockReturnValueOnce(now).mockReturnValue(now + 60000);
    await expect(readSignedImage({ objectId }, ports)).rejects.toThrow(
      "file_unavailable",
    );
  });
  it("reconciles and acknowledges exact claimed deletions only after Storage success", async () => {
    const ports = cleanup();
    await expect(cleanImages(ports)).resolves.toEqual({
      claimed: 1,
      removed: 1,
      retrying: 0,
    });
    expect(ports.reconcile.mock.invocationCallOrder[0]).toBeLessThan(
      ports.claim.mock.invocationCallOrder[0]!,
    );
    expect(ports.remove).toHaveBeenCalledWith(objectId);
    expect(ports.remove.mock.invocationCallOrder[0]).toBeLessThan(
      ports.finish.mock.invocationCallOrder[0]!,
    );
    expect(ports.finish).toHaveBeenCalledWith({
      objectId,
      claimId,
      result: "deleted",
    });
  });
  it("records bounded retry, refuses to count stale acknowledgements and does not hide acknowledgement failures", async () => {
    const ports = cleanup();
    ports.remove.mockRejectedValue(new Error("unavailable"));
    await expect(cleanImages(ports)).resolves.toEqual({
      claimed: 1,
      removed: 0,
      retrying: 1,
    });
    expect(ports.finish).toHaveBeenCalledWith({
      objectId,
      claimId,
      result: "retry",
    });
    ports.finish.mockResolvedValue(false);
    await expect(cleanImages(ports)).resolves.toEqual({
      claimed: 1,
      removed: 0,
      retrying: 0,
    });
    ports.finish.mockRejectedValue(new Error("unknown"));
    await expect(cleanImages(ports)).rejects.toThrow("unknown");
  });
  it("refuses malformed queue results before Storage work and handles an empty queue", async () => {
    const ports = cleanup();
    ports.reconcile.mockResolvedValue(21);
    await expect(cleanImages(ports)).rejects.toThrow();
    expect(ports.claim).not.toHaveBeenCalled();
    ports.reconcile.mockResolvedValue(0);
    ports.claim.mockResolvedValue([{ objectId, claimId, path: "elsewhere" }]);
    await expect(cleanImages(ports)).rejects.toThrow();
    expect(ports.remove).not.toHaveBeenCalled();
    ports.claim.mockResolvedValue([]);
    await expect(cleanImages(ports)).resolves.toEqual({
      claimed: 0,
      removed: 0,
      retrying: 0,
    });
  });
});
