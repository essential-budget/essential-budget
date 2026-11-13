import { describe, expect, it, vi } from "vitest";
import {
  decodeReportManifest,
  encodeReportManifest,
  reportArchiveEntrySchema,
  reportArchiveFilename,
  reportArchiveNames,
  reportArchiveReceiptSchema,
  reportDocumentType,
  reportManifestMaxBytes,
  reportManifestSchema,
} from "../src/report-archive.js";
import {
  inspectReportZipCentral,
  inspectReportZipEnd,
  inspectReportZipLocal,
  requireReportZipLayout,
} from "../src/report-zip.js";
import {
  inspectPortableZipCentral,
  encodePortableZipEnd,
  capturePortableZipInput,
} from "../src/portable-zip.js";
import { portableArchiveEntrySchema } from "../src/portable-manifest.js";
import { ageX25519CiphertextSize } from "../src/age-stream.js";
import { reportZipFixture as fixture } from "./report-zip-fixture.js";
import { id } from "./fixtures.js";

const bytes = (value: string) => new Uint8Array(Buffer.from(value, "hex"));
function manifest() {
  return {
    format: "essential-budget-report-v1",
    createdAt: "2026-01-01T12:00:00.000Z",
    key: {
      keyId: id(1),
      recipient: "age1" + "q".repeat(58),
      identitySha256: "a".repeat(64),
    },
    document: {
      kind: "csv",
      title: "Synthetic budget",
      plaintextBytes: 4194305,
      plaintextSha256: "b".repeat(64),
      ciphertextBytes: 4195529,
      ciphertextSha256: "c".repeat(64),
    },
  };
}
function entry(name = "document.age", size = 4195529) {
  return {
    name,
    compressedBytes: size,
    uncompressedBytes: size,
    compressionMethod: 0,
    encrypted: false,
    directory: false,
    symlink: false,
  };
}

describe("protected report metadata", () => {
  it("rejects an over-bound title before allocating encoded metadata", () => {
    const input = manifest();
    input.document.title = "x".repeat(reportManifestMaxBytes + 1);
    const encode = vi.spyOn(TextEncoder.prototype, "encode");
    try {
      expect(() => encodeReportManifest(input)).toThrow();
      expect(encode).not.toHaveBeenCalled();
    } finally {
      encode.mockRestore();
    }
  });
  it("round-trips canonical Unicode metadata while deriving only fixed output names", () => {
    const input = manifest();
    input.document.title = 'Café, "January" 🧾';
    const encoded = encodeReportManifest(input);
    const captured = decodeReportManifest(encoded);
    expect(captured).toEqual(input);
    expect(captured).not.toBe(input);
    const before = encoded.slice();
    encoded.fill(0);
    expect(captured.document.title).toBe(input.document.title);
    expect(encodeReportManifest(captured)).toEqual(before);
    expect(reportArchiveFilename).toBe("essential-budget-report.zip");
    expect(reportArchiveNames).toEqual([
      "key.age",
      "manifest.age",
      "document.age",
    ]);
    expect(reportDocumentType("csv")).toEqual({
      filename: "report.csv",
      mediaType: "text/csv; charset=utf-8",
    });
    expect(reportDocumentType("xlsx")).toEqual({
      filename: "report.xlsx",
      mediaType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    expect(reportDocumentType("pdf")).toEqual({
      filename: "report.pdf",
      mediaType: "application/pdf",
    });
    expect(() => reportDocumentType("../private.csv")).toThrow();
  });
  it.each([
    { format: "essential-budget-portable-v1" },
    { createdAt: "2026-01-01" },
    { passphrase: "Synthetic unsupported field" },
    { key: {} },
  ])("rejects unsupported or secret-bearing metadata %j", (patch) => {
    expect(
      reportManifestSchema.safeParse({ ...manifest(), ...patch }).success,
    ).toBe(false);
  });
  it.each([
    { kind: "html" },
    { title: "" },
    { plaintextBytes: 0 },
    { plaintextBytes: -1 },
    { plaintextBytes: 1.5 },
    { plaintextBytes: Number.MAX_SAFE_INTEGER + 1 },
    {
      plaintextBytes: Number.MAX_SAFE_INTEGER,
      ciphertextBytes: Number.MAX_SAFE_INTEGER,
    },
    { ciphertextBytes: 4195528 },
    { plaintextSha256: "z".repeat(64) },
    { ciphertextSha256: "A".repeat(64) },
    { filename: "../../private.csv" },
  ])("rejects invalid document facts %j", (patch) => {
    const input = manifest();
    expect(
      reportManifestSchema.safeParse({
        ...input,
        document: { ...input.document, ...patch },
      }).success,
    ).toBe(false);
  });
  it("bounds metadata independently of the document size and rejects a larger metadata record", () => {
    const input = manifest();
    const overhead =
      encodeReportManifest(input).length - input.document.title.length;
    input.document.title = "x".repeat(reportManifestMaxBytes - overhead);
    expect(encodeReportManifest(input).length).toBe(reportManifestMaxBytes);
    expect(decodeReportManifest(encodeReportManifest(input))).toEqual(input);
    input.document.title += "x";
    expect(() => encodeReportManifest(input)).toThrow("invalid_input");
    const large = manifest();
    large.document.plaintextBytes = 4294967296;
    large.document.ciphertextBytes = ageX25519CiphertextSize(
      large.document.plaintextBytes,
    );
    expect(decodeReportManifest(encodeReportManifest(large))).toEqual(large);
  });
  it("refuses malformed bytes, noncanonical JSON and invalid UTF-8", () => {
    const input = manifest();
    const encoded = encodeReportManifest(input);
    const detached = new Uint8Array(1);
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    const invalid: unknown[] = [
      null,
      [],
      detached,
      new Uint8Array(),
      new Uint8Array(new SharedArrayBuffer(1)),
      new Uint8Array(reportManifestMaxBytes + 1),
      new Uint8Array([255]),
    ];
    for (const value of [
      "{",
      "{}",
      JSON.stringify(input) + " ",
      JSON.stringify({
        document: input.document,
        format: input.format,
        createdAt: input.createdAt,
        key: input.key,
      }),
      JSON.stringify({ ...input, extra: true }),
    ])
      invalid.push(new TextEncoder().encode(value));
    for (const value of invalid)
      expect(() => decodeReportManifest(value)).toThrow("recovery_invalid");
    expect(decodeReportManifest(encoded)).toEqual(input);
  });
});

describe("separate report entry policy", () => {
  it("admits a large encrypted document while keeping backup parts bounded", () => {
    expect(
      reportArchiveEntrySchema.parse(entry("document.age", 4198401))
        .uncompressedBytes,
    ).toBe(4198401);
    expect(
      portableArchiveEntrySchema.safeParse(entry(`${id(1)}.age`, 4198401))
        .success,
    ).toBe(false);
    expect(() =>
      capturePortableZipInput({
        name: `${id(1)}.age`,
        offset: 0,
        bytes: new Uint8Array(4198401),
      }),
    ).toThrow();
    expect(
      reportArchiveEntrySchema.safeParse(entry("key.age", 4096)).success,
    ).toBe(true);
    expect(
      reportArchiveEntrySchema.safeParse(entry("manifest.age", 65736)).success,
    ).toBe(true);
    expect(
      reportArchiveEntrySchema.safeParse(entry("document.age", 201)).success,
    ).toBe(true);
    expect(
      reportArchiveEntrySchema.safeParse(
        entry("document.age", Number.MAX_SAFE_INTEGER),
      ).success,
    ).toBe(true);
  });
  it.each([
    { name: "../document.age" },
    { name: `${id(1)}.age` },
    { compressionMethod: 8 },
    { encrypted: true },
    { directory: true },
    { symlink: true },
    { uncompressedBytes: 4195530 },
    { name: "key.age", compressedBytes: 4097, uncompressedBytes: 4097 },
    { name: "manifest.age", compressedBytes: 65737, uncompressedBytes: 65737 },
    { compressedBytes: 200, uncompressedBytes: 200 },
    { compressedBytes: 0, uncompressedBytes: 0 },
  ])("rejects forbidden entry shapes %j", (patch) => {
    expect(
      reportArchiveEntrySchema.safeParse({ ...entry(), ...patch }).success,
    ).toBe(false);
  });
});

describe("strict report ZIP64 framing", () => {
  it("binds full readback facts to exact fixed framing and separate entry limits", () => {
    const input = {
      bytes: 16782893,
      sha256: "a".repeat(64),
      key: { bytes: 300, sha256: "b".repeat(64) },
      manifest: { bytes: 500, sha256: "c".repeat(64) },
      document: { bytes: 16781513, sha256: "d".repeat(64) },
    };
    expect(reportArchiveReceiptSchema.parse(input)).toEqual(input);
    for (const patch of [
      { bytes: input.bytes - 1 },
      { bytes: Number.MAX_SAFE_INTEGER + 1 },
      { sha256: "A".repeat(64) },
      { key: { ...input.key, bytes: 4097 } },
      { manifest: { ...input.manifest, bytes: 65737 } },
      { document: { ...input.document, bytes: 200 } },
      { document: { ...input.document, bytes: Number.MAX_SAFE_INTEGER } },
      { name: "private.csv" },
    ])
      expect(
        reportArchiveReceiptSchema.safeParse({ ...input, ...patch }).success,
      ).toBe(false);
  });
  it("reads the independent writer fixture and its exact three-entry layout", () => {
    const directory = inspectReportZipEnd(
      bytes(fixture.end),
      fixture.archiveBytes,
    );
    expect(directory).toEqual(fixture.directory);
    const entries = fixture.records.map((record) =>
      inspectReportZipCentral(bytes(record.central)),
    );
    expect(entries.map((row) => row.name)).toEqual(reportArchiveNames);
    const layout = requireReportZipLayout(entries, directory);
    expect(layout).toEqual(entries);
    expect(Object.isFrozen(layout)).toBe(true);
    for (const [index, record] of fixture.records.entries()) {
      expect(Object.isFrozen(layout[index])).toBe(true);
      expect(() =>
        inspectReportZipLocal(
          bytes(record.header),
          bytes(record.descriptor),
          layout[index],
        ),
      ).not.toThrow();
    }
    expect(() =>
      inspectPortableZipCentral(bytes(fixture.records[2].central)),
    ).toThrow();
    expect(
      inspectPortableZipCentral(bytes(fixture.records[0].central)).name,
    ).toBe("key.age");
  });
  it("rejects missing or extra entries and an expanded directory before inspecting payloads", () => {
    for (const patch of [{ entries: 2 }, { entries: 4 }, { bytes: 237 }]) {
      const directory = { ...fixture.directory, ...patch };
      expect(() =>
        inspectReportZipEnd(
          encodePortableZipEnd(directory),
          directory.offset + directory.bytes + 98,
        ),
      ).toThrow("recovery_invalid");
    }
    const directory = fixture.directory;
    const entries = fixture.records.map((record) =>
      inspectReportZipCentral(bytes(record.central)),
    );
    for (const value of [null, [], entries.slice(1), [...entries, entries[0]]])
      expect(() => requireReportZipLayout(value, directory)).toThrow();
    expect(() =>
      requireReportZipLayout(entries, { ...directory, entries: 4 }),
    ).toThrow();
    expect(() =>
      requireReportZipLayout(entries, { ...directory, bytes: 237 }),
    ).toThrow();
    expect(() =>
      requireReportZipLayout(entries, {
        ...directory,
        offset: directory.offset + 1,
      }),
    ).toThrow();
  });
  it("rejects reordered, duplicate, shifted, oversized or privately dated entries", () => {
    const entries = fixture.records.map((record) =>
      inspectReportZipCentral(bytes(record.central)),
    );
    for (const values of [
      [entries[1], entries[0], entries[2]],
      [entries[0], entries[0], entries[2]],
      [{ ...entries[0], offset: 1 }, ...entries.slice(1)],
      [{ ...entries[0], bytes: 4097 }, ...entries.slice(1)],
      [{ ...entries[0], time: 1 }, ...entries.slice(1)],
      [{ ...entries[0], date: 34 }, ...entries.slice(1)],
    ])
      expect(() => requireReportZipLayout(values, fixture.directory)).toThrow();
    const header = bytes(fixture.records[2].header);
    header[0] = 0;
    expect(() =>
      inspectReportZipLocal(
        header,
        bytes(fixture.records[2].descriptor),
        entries[2],
      ),
    ).toThrow();
    const descriptor = bytes(fixture.records[2].descriptor);
    descriptor[4] = descriptor[4]! ^ 1;
    expect(() =>
      inspectReportZipLocal(
        bytes(fixture.records[2].header),
        descriptor,
        entries[2],
      ),
    ).toThrow();
  });
});
