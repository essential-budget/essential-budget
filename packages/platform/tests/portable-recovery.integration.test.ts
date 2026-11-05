import {
  Decrypter,
  Encrypter,
  type ReadableStreamWithSize,
} from "age-encryption";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { portableBytesSha256 } from "@essential-budget/core/portable-cipher";
import {
  portableEntryName,
  type PortableManifest,
} from "@essential-budget/core/portable-manifest";
import { platformError } from "@essential-budget/core/errors";
import { recoveryWorkFactor } from "@essential-budget/core/recovery-keys";
import { recoverPortableArchive } from "../src/portable-recovery.js";
import { encryptPortableBytes } from "../src/portable-encryption.js";
import {
  exportFixturePassphrase,
  exportFixtureId as id,
} from "../probes/portable-export-fixture.js";
import {
  preparePortableRecoveryFixture,
  changeRecoveryFixture,
  recoveryHarness,
  type RecoveryFixture,
} from "./portable-recovery-fixture.js";
let small: RecoveryFixture, large: RecoveryFixture;
beforeAll(async () => {
  const fixture = await preparePortableRecoveryFixture();
  small = await fixture.create();
  large = await fixture.create(254);
}, 30000);
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
async function refused(
  archive: Map<string, Uint8Array>,
  code = "recovery_invalid",
) {
  const h = recoveryHarness(archive);
  await expect(recoverPortableArchive(h.input)).rejects.toMatchObject({ code });
  expect(h.input.catalog.dispose).toHaveBeenCalledOnce();
  expect(h.input.catalog.assertComplete).not.toHaveBeenCalled();
  expect(h.retained.every((bytes) => bytes.every((byte) => byte === 0))).toBe(
    true,
  );
  return h;
}
describe("authenticated bounded portable recovery", () => {
  it("emits images only after every authenticated source row even when the archive lists images first", async () => {
    const archive = await changeRecoveryFixture(small, (_manifest, pages) => {
      const page = pages[0]!;
      const at = page.parts.findIndex((part) => part.kind === "image");
      expect(at).toBeGreaterThanOrEqual(0);
      const [image] = page.parts.splice(at, 1);
      page.parts.unshift(image!);
    });
    const h = recoveryHarness(archive);
    const order: string[] = [];
    const receive = h.input.part.getMockImplementation()!;
    h.input.part.mockImplementation(async (value) => {
      order.push(value.part.kind);
      await receive(value);
    });
    await recoverPortableArchive(h.input);
    expect(order.indexOf("image")).toBeGreaterThan(order.lastIndexOf("data"));
    for (const [entity, bytes] of small.source.plain)
      expect(h.data.get(entity)).toEqual([...bytes]);
  });

  it("authenticates exact small and multi-page exports, decodes images and erases acknowledged plaintext", async () => {
    for (const fixture of [small, large]) {
      const h = recoveryHarness(fixture.archive);
      h.input.manifest.mockImplementation(async (manifest) => {
        if (manifest.scope === "budget") manifest.contents.budget = 999;
      });
      const result = await recoverPortableArchive(h.input);
      expect(result.manifest).toEqual(fixture.manifest);
      expect(result.entries).toBe(fixture.archive.size);
      expect(result.pages).toBe(fixture.pages.length);
      expect(h.input.catalog.assertComplete).toHaveBeenCalledOnce();
      expect(h.input.catalog.dispose).toHaveBeenCalledOnce();
      expect(h.input.validateImage).toHaveBeenCalledOnce();
      for (const [entity, bytes] of fixture.source.plain)
        expect(h.data.get(entity)).toEqual([...bytes]);
      expect(
        h.retained.every((bytes) => bytes.every((byte) => byte === 0)),
      ).toBe(true);
    }
  }, 30000);
  it("finishes cooperative projection steps before reading or decoding any image", async () => {
    const h = recoveryHarness(small.archive);
    const image = small.pages[0]!.parts.find((part) => part.kind === "image")!;
    let projected = false;
    h.input.rowsReady.mockImplementation(async function* (manifest) {
      for (const [entity, bytes] of small.source.plain)
        expect(h.data.get(entity)).toEqual([...bytes]);
      expect(
        h.input.catalog.read.mock.calls.some(
          ([name]) => name === portableEntryName(image.id),
        ),
      ).toBe(false);
      expect(h.input.validateImage).not.toHaveBeenCalled();
      yield;
      await Promise.resolve();
      yield;
      projected = true;
      if (manifest.scope === "budget") manifest.contents.budget = 999;
    });
    const validate = h.input.validateImage.getMockImplementation()!;
    h.input.validateImage.mockImplementation(async (bytes, mime) => {
      expect(projected).toBe(true);
      return validate(bytes, mime);
    });
    expect((await recoverPortableArchive(h.input)).manifest).toEqual(
      small.manifest,
    );
    expect(h.input.rowsReady).toHaveBeenCalledOnce();
    expect(h.input.catalog.openImageSpool).toHaveBeenCalledOnce();
  });
  it("never projects or reads deferred image bytes when a later data row is incomplete", async () => {
    const archive = await changeRecoveryFixture(
      small,
      async (manifest, pages, entries) => {
        const page = pages[0]!;
        const at = page.parts.findIndex((part) => part.kind === "image");
        const [image] = page.parts.splice(at, 1);
        page.parts.unshift(image!);
        const part = page.parts.findLast(
          (part) => part.kind === "data" && part.entity === "budget",
        )!;
        if (part.kind !== "data") throw new Error("Missing data fragment");
        const bytes = small.source.plain
          .get("budget")!
          .slice(part.offset, part.offset + part.plaintextBytes);
        bytes[bytes.length - 1] = 32;
        const encrypted = await encryptPortableBytes({
          recipient: manifest.key.recipient,
          plaintext: bytes,
        });
        Object.assign(part, {
          plaintextSha256: encrypted.plaintextSha256,
          ciphertextBytes: encrypted.ciphertextBytes,
          ciphertextSha256: encrypted.ciphertextSha256,
        });
        entries.set(portableEntryName(part.id), encrypted.ciphertext);
      },
    );
    const h = await refused(archive);
    expect(h.input.rowsReady).not.toHaveBeenCalled();
    expect(h.input.validateImage).not.toHaveBeenCalled();
    expect(
      h.input.part.mock.calls.every(([value]) => value.part.kind === "data"),
    ).toBe(true);
  });
  it("preserves projection failure over cleanup failure and refuses failed normal closure", async () => {
    for (const failing of [true, false]) {
      const h = recoveryHarness(small.archive);
      const close = vi.fn(async () => {
        throw platformError("recovery_storage");
      });
      h.input.rowsReady.mockReturnValue({
        [Symbol.asyncIterator]() {
          return {
            async next(): Promise<IteratorResult<void>> {
              if (failing) throw platformError("denied");
              return { done: true, value: undefined };
            },
            return: close,
          };
        },
      });
      await expect(recoverPortableArchive(h.input)).rejects.toEqual(
        platformError(failing ? "denied" : "recovery_storage"),
      );
      expect(close).toHaveBeenCalledOnce();
      expect(h.input.validateImage).not.toHaveBeenCalled();
      expect(h.input.catalog.dispose).toHaveBeenCalledOnce();
    }
  });
  it("bounds cancellation of a lost projection iterator and still disposes the catalog", async () => {
    const h = recoveryHarness(small.archive);
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const close = vi.fn(() => new Promise<IteratorResult<void>>(() => {}));
    h.input.rowsReady.mockReturnValue({
      [Symbol.asyncIterator]() {
        return {
          next() {
            entered();
            return new Promise<IteratorResult<void>>(() => {});
          },
          return: close,
        };
      },
    });
    const pending = recoverPortableArchive(h.input);
    const rejected = expect(pending).rejects.toEqual(
      platformError("cancelled"),
    );
    await started;
    h.caller.abort();
    await rejected;
    expect(close).toHaveBeenCalledOnce();
    expect(h.input.validateImage).not.toHaveBeenCalled();
    expect(h.input.catalog.dispose).toHaveBeenCalledOnce();
    expect(h.retained.every((bytes) => bytes.every((byte) => byte === 0))).toBe(
      true,
    );
  });
  it("preserves a specific encrypted-spool failure that also invalidates its owner", async () => {
    const h = recoveryHarness(small.archive);
    h.input.catalog.openImageSpool.mockImplementationOnce(async () => {
      h.owner.abort();
      throw platformError("recovery_storage");
    });
    await expect(recoverPortableArchive(h.input)).rejects.toEqual(
      platformError("recovery_storage"),
    );
    expect(h.input.rowsReady).not.toHaveBeenCalled();
    expect(h.input.validateImage).not.toHaveBeenCalled();
    expect(h.input.catalog.dispose).toHaveBeenCalledOnce();
  });
  it("refuses a wrong passphrase and permits an explicit retry with a fresh consume-once catalog", async () => {
    const h = recoveryHarness(small.archive);
    await expect(
      recoverPortableArchive({ ...h.input, passphrase: "wrong" }),
    ).rejects.toEqual(platformError("recovery_invalid"));
    expect(h.input.manifest).not.toHaveBeenCalled();
    expect(h.input.catalog.dispose).toHaveBeenCalledOnce();
    await expect(
      recoverPortableArchive(recoveryHarness(small.archive).input),
    ).resolves.toMatchObject({ entries: 8 });
  }, 30000);
  it("rejects noncanonical keys and untrusted scrypt cost before expensive decryption", async () => {
    const decrypt = vi.spyOn(Decrypter.prototype, "decrypt");
    const key = small.archive.get("key.age")!.slice();
    const offset = new TextDecoder()
      .decode(key.subarray(0, 80))
      .indexOf(" 18\n");
    expect(offset).toBeGreaterThan(0);
    key[offset + 1] = 57;
    const archive = new Map(small.archive);
    archive.set("key.age", key);
    await refused(archive);
    expect(decrypt).not.toHaveBeenCalled();
    for (const passphrase of ["", "x".repeat(4097), null]) {
      const h = recoveryHarness(small.archive);
      await expect(
        recoverPortableArchive({ ...h.input, passphrase }),
      ).rejects.toEqual(platformError("recovery_invalid"));
      expect(h.input.catalog.read).not.toHaveBeenCalled();
    }
  });
  it("refuses an authenticated private identity with extra lines", async () => {
    const writer = new Encrypter();
    writer.setPassphrase(exportFixturePassphrase);
    writer.setScryptWorkFactor(recoveryWorkFactor);
    const archive = new Map(small.archive);
    archive.set(
      "key.age",
      await writer.encrypt("AGE-SECRET-KEY-1" + "A".repeat(58) + "\n\n"),
    );
    const h = await refused(archive);
    expect(h.input.catalog.read.mock.calls.map(([name]) => name)).toEqual([
      "key.age",
    ]);
  }, 30000);
  it("binds the recovered root to recipient, encrypted key digest and complete actual archive count", async () => {
    for (const change of [
      (manifest: PortableManifest) => {
        manifest.key.recipient = "age1" + "q".repeat(58);
      },
      (manifest: PortableManifest) => {
        manifest.key.identitySha256 = "0".repeat(64);
      },
    ]) {
      const h = await refused(await changeRecoveryFixture(small, change));
      expect(h.input.manifest).not.toHaveBeenCalled();
    }
    const archive = new Map(small.archive);
    archive.set(id(999) + ".age", new Uint8Array([1]));
    expect((await refused(archive)).input.manifest).not.toHaveBeenCalled();
  }, 30000);
  it("refuses corrupted authenticated root bytes and valid ciphertext with invalid UTF-8", async () => {
    const archive = new Map(small.archive),
      root = archive.get("manifest.age")!.slice();
    root[root.length - 1] = root[root.length - 1]! ^ 1;
    archive.set("manifest.age", root);
    await refused(archive);
    archive.set(
      "manifest.age",
      (
        await encryptPortableBytes({
          recipient: small.manifest.key.recipient,
          plaintext: new Uint8Array([34, 255, 34]),
        })
      ).ciphertext,
    );
    await refused(archive);
  }, 30000);
  it("authenticates page bytes and rejects incorrect page context and cross-page fragment offsets", async () => {
    const corrupted = new Map(small.archive),
      name = portableEntryName(small.manifest.firstPage.id),
      bytes = corrupted.get(name)!.slice();
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
    corrupted.set(name, bytes);
    await refused(corrupted);
    for (const kind of ["generation", "position", "offset", "cycle"] as const) {
      await refused(
        await changeRecoveryFixture(large, (_manifest, pages) => {
          if (kind === "generation") pages[0]!.generationId = id(999);
          if (kind === "position") pages[0]!.position = 2;
          if (kind === "cycle")
            pages[1]!.nextPage = { ...large.manifest.firstPage };
          if (kind === "offset") {
            const part = pages[1]!.parts.find((part) => part.kind === "data")!;
            if (part.kind === "data") part.offset++;
          }
        }),
      );
    }
  }, 30000);
  it("verifies both ciphertext and actual plaintext hashes and lengths", async () => {
    for (const kind of [
      "cipher-length",
      "cipher-hash",
      "plain-length",
      "plain-hash",
    ] as const) {
      const archive = await changeRecoveryFixture(small, (_manifest, pages) => {
        const part = pages[0]!.parts.find((part) => part.kind === "data")!;
        if (kind === "cipher-length") part.ciphertextBytes++;
        if (kind === "cipher-hash") part.ciphertextSha256 = "0".repeat(64);
        if (kind === "plain-length") part.plaintextBytes++;
        if (kind === "plain-hash") part.plaintextSha256 = "0".repeat(64);
      });
      await refused(archive);
    }
  }, 30000);
  it("requires actual trusted image decoding and exact declared dimensions", async () => {
    const archive = await changeRecoveryFixture(small, (_manifest, pages) => {
      const part = pages[0]!.parts.find((part) => part.kind === "image")!;
      if (part.kind === "image") part.metadata.width++;
    });
    const h = await refused(archive);
    expect(h.input.validateImage).toHaveBeenCalledOnce();
    const badImage = await changeRecoveryFixture(
      small,
      async (_manifest, pages, archive) => {
        const part = pages[0]!.parts.find((part) => part.kind === "image")!;
        if (part.kind !== "image") throw new Error("Missing fixture image");
        const plain = small.source.image.slice();
        plain[42] = plain[42]! ^ 1;
        const encrypted = await encryptPortableBytes({
          recipient: small.manifest.key.recipient,
          plaintext: plain,
        });
        part.metadata.sha256 = await portableBytesSha256(plain);
        Object.assign(part, {
          plaintextSha256: part.metadata.sha256,
          ciphertextBytes: encrypted.ciphertextBytes,
          ciphertextSha256: encrypted.ciphertextSha256,
        });
        archive.set(portableEntryName(part.id), encrypted.ciphertext);
      },
    );
    await refused(badImage);
  }, 30000);
  it("rejects a persistent image collision before decoding or emitting that image", async () => {
    const h = recoveryHarness(small.archive);
    h.input.catalog.reserveImage.mockResolvedValue(false);
    await expect(recoverPortableArchive(h.input)).rejects.toEqual(
      platformError("recovery_invalid"),
    );
    expect(h.input.validateImage).not.toHaveBeenCalled();
    expect(h.input.catalog.dispose).toHaveBeenCalledOnce();
  });
  it("refuses duplicate image objects across independently authenticated pages", async () => {
    const archive = await changeRecoveryFixture(
      large,
      async (manifest, pages, archive) => {
        const image = pages[1]!.parts.find((part) => part.kind === "image")!;
        if (image.kind !== "image" || manifest.scope !== "budget")
          throw new Error("Expected synthetic budget image");
        const duplicate = { ...structuredClone(image), id: id(555) };
        pages[0]!.parts.push(duplicate);
        archive.set(
          portableEntryName(duplicate.id),
          archive.get(portableEntryName(image.id))!.slice(),
        );
        manifest.partCount++;
        manifest.imageCount++;
        manifest.contents["file-object"]++;
        const rows = pages[1]!.parts.find(
          (part) => part.kind === "data" && part.entity === "file-object",
        )!;
        if (rows.kind !== "data") throw new Error("Expected file-object rows");
        const text = new TextDecoder().decode(
          large.source.plain.get("file-object")!,
        );
        const plaintext = new TextEncoder().encode(
          text + text.replace(id(5), id(556)),
        );
        const encrypted = await encryptPortableBytes({
          recipient: manifest.key.recipient,
          plaintext,
        });
        rows.rows++;
        Object.assign(rows, {
          plaintextBytes: encrypted.plaintextBytes,
          plaintextSha256: encrypted.plaintextSha256,
          ciphertextBytes: encrypted.ciphertextBytes,
          ciphertextSha256: encrypted.ciphertextSha256,
        });
        archive.set(portableEntryName(rows.id), encrypted.ciphertext);
      },
    );
    const h = await refused(archive);
    expect(
      h.input.catalog.reserveImage.mock.calls.map(([objectId]) => objectId),
    ).toEqual([id(5), id(5)]);
    expect(h.input.validateImage).toHaveBeenCalledOnce();
  });
  it("permits equal image-object and archive-part UUIDs in separate namespaces", async () => {
    const archive = await changeRecoveryFixture(small, (_manifest, pages) => {
      const image = pages[0]!.parts.find((part) => part.kind === "image")!;
      if (image.kind === "image") image.objectId = image.id;
    });
    await expect(
      recoverPortableArchive(recoveryHarness(archive).input),
    ).resolves.toMatchObject({ images: 1, entries: 8 });
  });
  it("rejects part reuse across pages and explicit page length/hash disagreement", async () => {
    const firstId = large.pages[0]!.parts[0]!.id;
    const reused = await refused(
      await changeRecoveryFixture(large, (_manifest, pages) => {
        pages[1]!.parts[0]!.id = firstId;
      }),
    );
    expect(
      reused.input.catalog.read.mock.calls.filter(
        ([name]) => name === portableEntryName(firstId),
      ),
    ).toHaveLength(2);
    for (const field of ["ciphertextBytes", "ciphertextSha256"] as const) {
      await refused(
        await changeRecoveryFixture(small, (manifest, pages) => {
          pages.length = 0;
          if (field === "ciphertextBytes") manifest.firstPage.ciphertextBytes++;
          else manifest.firstPage.ciphertextSha256 = "0".repeat(64);
        }),
      );
    }
  }, 30000);
  it("preserves a native image reservation failure even when it invalidates its owner", async () => {
    const h = recoveryHarness(small.archive);
    h.input.catalog.reserveImage.mockImplementationOnce(async () => {
      h.owner.abort();
      throw platformError("recovery_storage");
    });
    await expect(recoverPortableArchive(h.input)).rejects.toEqual(
      platformError("recovery_storage"),
    );
    expect(h.input.validateImage).not.toHaveBeenCalled();
    expect(h.input.catalog.dispose).toHaveBeenCalledOnce();
  });
  it("rejects authenticated data with invalid UTF-8, false row counts or unfinished final rows", async () => {
    for (const kind of [
      "utf8",
      "newline",
      "truncated",
      "unfinished",
    ] as const) {
      const archive = await changeRecoveryFixture(
        small,
        async (manifest, pages, archive) => {
          const data = pages[0]!.parts.filter(
            (part) => part.kind === "data" && part.entity === "budget",
          );
          const part = data[data.length - 1]!;
          if (part.kind !== "data") throw new Error("Expected budget fragment");
          let plaintext: Uint8Array = small.source.plain
            .get("budget")!
            .slice(part.offset, part.offset + part.plaintextBytes);
          if (kind === "utf8") plaintext[0] = 255;
          if (kind === "newline") plaintext[0] = 10;
          if (kind === "truncated")
            plaintext = new Uint8Array([...plaintext, 0xe2, 0x82]);
          if (kind === "unfinished")
            plaintext = new Uint8Array([...plaintext, 65]);
          const encrypted = await encryptPortableBytes({
            recipient: manifest.key.recipient,
            plaintext,
          });
          Object.assign(part, {
            plaintextBytes: encrypted.plaintextBytes,
            plaintextSha256: encrypted.plaintextSha256,
            ciphertextBytes: encrypted.ciphertextBytes,
            ciphertextSha256: encrypted.ciphertextSha256,
          });
          archive.set(portableEntryName(part.id), encrypted.ciphertext);
        },
      );
      await refused(archive);
    }
  }, 30000);
  it("recovers a valid Unicode code point split between independently encrypted parts", async () => {
    let expected: Uint8Array | undefined;
    const archive = await changeRecoveryFixture(
      small,
      async (manifest, pages, archive) => {
        const data = pages[0]!.parts.filter(
          (part) => part.kind === "data" && part.entity === "budget",
        );
        const boundary = data[0]!.plaintextBytes;
        expected = small.source.plain.get("budget")!.slice();
        expected.set([0xe2, 0x82, 0xac], boundary - 1);
        // This synthetic replacement remains inside the JSON string value.
        expect(() =>
          JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(expected),
          ),
        ).not.toThrow();
        for (const part of data) {
          if (part.kind !== "data") throw new Error("Expected budget fragment");
          const encrypted = await encryptPortableBytes({
            recipient: manifest.key.recipient,
            plaintext: expected.slice(
              part.offset,
              part.offset + part.plaintextBytes,
            ),
          });
          Object.assign(part, {
            plaintextSha256: encrypted.plaintextSha256,
            ciphertextBytes: encrypted.ciphertextBytes,
            ciphertextSha256: encrypted.ciphertextSha256,
          });
          archive.set(portableEntryName(part.id), encrypted.ciphertext);
        }
      },
    );
    const h = recoveryHarness(archive);
    await expect(recoverPortableArchive(h.input)).resolves.toMatchObject({
      entries: 8,
    });
    expect(h.data.get("budget")).toEqual([...expected!]);
  });
  it("cleans up cancellation while a callback is pending and erases its provisional bytes", async () => {
    const h = recoveryHarness(small.archive);
    let entered!: () => void, release!: () => void, plaintext!: Uint8Array;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    h.input.part.mockImplementation(async (value) => {
      plaintext = value.plaintext;
      entered();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    const running = recoverPortableArchive(h.input),
      assertion = expect(running).rejects.toEqual(platformError("cancelled"));
    await ready;
    h.caller.abort();
    await assertion;
    expect(plaintext.every((byte) => byte === 0)).toBe(true);
    expect(h.input.catalog.dispose).toHaveBeenCalledOnce();
    expect(h.input.catalog.assertComplete).not.toHaveBeenCalled();
    release();
    await Promise.resolve();
    expect(h.input.part).toHaveBeenCalledOnce();
  }, 30000);
  it("erases crypto bytes that settle after cancellation without further catalog reads", async () => {
    const h = recoveryHarness(small.archive);
    let entered!: () => void, release!: (value: Uint8Array) => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    function delayed(
      file: Uint8Array,
      format?: "uint8array",
    ): Promise<Uint8Array>;
    function delayed(file: Uint8Array, format: "text"): Promise<string>;
    function delayed(
      file: ReadableStream<Uint8Array>,
    ): Promise<ReadableStreamWithSize>;
    async function delayed(
      file: Uint8Array | ReadableStream<Uint8Array>,
      format?: "text" | "uint8array",
    ): Promise<Uint8Array | string | ReadableStreamWithSize> {
      if (!(file instanceof Uint8Array) || format === "text")
        throw new Error("Unexpected synthetic crypto call");
      entered();
      return new Promise<Uint8Array>((resolve) => {
        release = resolve;
      });
    }
    vi.spyOn(Decrypter.prototype, "decrypt").mockImplementationOnce(delayed);
    const running = recoverPortableArchive(h.input),
      assertion = expect(running).rejects.toEqual(platformError("cancelled"));
    await ready;
    h.caller.abort();
    await assertion;
    const late = new Uint8Array([1, 2, 3]);
    release(late);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect([...late]).toEqual([0, 0, 0]);
    expect(h.input.catalog.read).toHaveBeenCalledTimes(1);
  });
  it("preserves concrete storage/retry failures after catalog invalidation and sanitizes unknown errors", async () => {
    for (const [failure, code] of [
      [platformError("recovery_storage"), "recovery_storage"],
      [platformError("retry_later"), "retry_later"],
      [new RangeError("synthetic details"), "recovery_memory"],
      [new Error("synthetic details"), "recovery_invalid"],
    ] as const) {
      const h = recoveryHarness(small.archive);
      h.input.catalog.read.mockImplementationOnce(async () => {
        if ("code" in failure) h.owner.abort();
        throw failure;
      });
      await expect(recoverPortableArchive(h.input)).rejects.toEqual(
        platformError(code),
      );
      expect(h.input.catalog.dispose).toHaveBeenCalledOnce();
    }
  });
  it("bounds pending IO and refuses over-deadline work even before a delayed timer callback", async () => {
    vi.useFakeTimers();
    const h = recoveryHarness(small.archive);
    h.input.catalog.read.mockImplementationOnce(() => new Promise(() => {}));
    const running = recoverPortableArchive(h.input),
      assertion = expect(running).rejects.toEqual(platformError("retry_later"));
    await vi.advanceTimersByTimeAsync(10000);
    await assertion;
    vi.useRealTimers();
    const other = recoveryHarness(small.archive);
    let late = false;
    vi.spyOn(performance, "now").mockImplementation(() => (late ? 10001 : 0));
    other.input.catalog.read.mockImplementationOnce(async () => {
      late = true;
      return small.archive.get("key.age")!.slice();
    });
    await expect(recoverPortableArchive(other.input)).rejects.toEqual(
      platformError("retry_later"),
    );
    expect(other.input.catalog.read).toHaveBeenCalledOnce();
  });
  it("consumes bounded part progress beyond a single-request deadline before releasing plaintext", async () => {
    const h = recoveryHarness(small.archive);
    let elapsed = 0,
      steps = 0;
    vi.spyOn(performance, "now").mockImplementation(() => elapsed);
    await recoverPortableArchive({
      ...h.input,
      async *part(value) {
        for (let step = 0; step < 6; step++) {
          elapsed += 9000;
          steps++;
          yield;
        }
        await h.input.part(value);
      },
    });
    expect(steps).toBe(30);
    expect(elapsed).toBeGreaterThan(10000);
    expect(h.retained).toHaveLength(5);
    expect(h.input.catalog.dispose).toHaveBeenCalledOnce();
  });
  it("clears provisional plaintext and skips images when part progress fails or is cancelled", async () => {
    for (const reason of ["failure", "cancel"]) {
      const h = recoveryHarness(small.archive);
      let retained: Uint8Array | undefined;
      const running = recoverPortableArchive({
        ...h.input,
        async *part(value) {
          retained = value.plaintext;
          yield;
          if (reason === "cancel") h.caller.abort();
          else throw platformError("recovery_storage");
          yield;
        },
      });
      await expect(running).rejects.toMatchObject({
        code: reason === "cancel" ? "cancelled" : "recovery_storage",
      });
      expect(retained!.every((byte) => byte === 0)).toBe(true);
      expect(h.input.validateImage).not.toHaveBeenCalled();
      expect(h.input.catalog.dispose).toHaveBeenCalledOnce();
    }
  });
});
