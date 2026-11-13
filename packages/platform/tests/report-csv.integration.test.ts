import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Decrypter,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import { openReportCsvDocument } from "../src/report-csv.js";
import { encryptReportDocument } from "../src/report-encryption.js";
import { workbookFixtureTable } from "./report-workbook-fixture.js";

afterEach(() => {
  vi.restoreAllMocks();
});
const signal = () => new AbortController().signal;
function textTable(value: string) {
  return {
    ...workbookFixtureTable(),
    columns: [{ id: "name", label: "Name", kind: "text" }],
    rows: [{ kind: "record", id: "one", cells: [{ kind: "text", value }] }],
  };
}
async function drain(document: ReturnType<typeof openReportCsvDocument>) {
  const copies: Uint8Array[] = [],
    loans: Uint8Array[] = [];
  for (;;) {
    const chunk = await document.read(signal());
    if (loans.length)
      expect(loans.at(-1)!.every((byte) => byte === 0)).toBe(true);
    if (!chunk) break;
    expect(chunk.length).toBeGreaterThan(0);
    expect(chunk.length).toBeLessThanOrEqual(65536);
    // Every loan is independently valid UTF-8, including Unicode boundaries.
    new TextDecoder("utf-8", { fatal: true }).decode(chunk);
    copies.push(chunk.slice());
    loans.push(chunk);
  }
  return { bytes: new Uint8Array(Buffer.concat(copies)), copies, loans };
}
const expectedFixture =
  '"Flow","Amount","Date"\r\n' +
  '"\'=1+1",0.00,"Jan 2, 2026"\r\n' +
  '"_x0041_\rCafé 👛",-1.23,\r\n' +
  '"https://example.test",90071992547409.91,\r\n';

describe("owned CSV document source", () => {
  it("retains exact CSV semantics without BOM and detaches caller values at opening", async () => {
    const input = { table: workbookFixtureTable(), signal: signal() };
    const document = openReportCsvDocument(input);
    input.table.columns[0]!.label = "Changed";
    input.table.rows = [];
    input.signal = AbortSignal.abort();
    try {
      const result = await drain(document);
      expect(result.bytes).toEqual(new TextEncoder().encode(expectedFixture));
      expect(await document.read(signal())).toBeNull();
    } finally {
      document.dispose();
    }
    await expect(document.read(signal())).rejects.toMatchObject({
      code: "cancelled",
    });
  });
  it.each([1, 65534, 65535, 65536, 65537, 131071, 1048576])(
    "encodes a %s-character record across bounded independently valid loans",
    async (size) => {
      const text = "a".repeat(size) + '👛漢字é\r\n,"';
      const document = openReportCsvDocument({
        table: textTable(text),
        signal: signal(),
      });
      try {
        const result = await drain(document);
        expect(
          new TextDecoder("utf-8", { fatal: true }).decode(result.bytes),
        ).toBe('"Name"\r\n"' + "a".repeat(size) + '👛漢字é\r\n,"""\r\n');
        expect(
          Math.max(...result.copies.map((bytes) => bytes.length)),
        ).toBeLessThanOrEqual(65536);
      } finally {
        document.dispose();
      }
    },
  );
  it("keeps Unicode scalars whole when one, two or three spare bytes remain", async () => {
    // Header (8 bytes) and opening quote leave 65,527 bytes for record text.
    for (const spare of [1, 2, 3]) {
      const text = "a".repeat(65527 - spare) + "👛";
      const document = openReportCsvDocument({
        table: textTable(text),
        signal: signal(),
      });
      try {
        const result = await drain(document);
        expect(result.copies[0]!.length).toBe(65536 - spare);
        expect(new TextDecoder().decode(result.copies[1])).toBe('👛"\r\n');
      } finally {
        document.dispose();
      }
    }
  });
  it("retains header-only documents and exact zero/three-decimal amounts", async () => {
    for (const [table, expected] of [
      [{ ...workbookFixtureTable(), rows: [] }, '"Flow","Amount","Date"\r\n'],
      [
        { ...workbookFixtureTable(), currency: "KWD", formatLocale: "es-ES" },
        expectedFixture
          .replace("0.00,", "0.000,")
          .replace("Jan 2, 2026", "2 ene 2026")
          .replace("-1.23,", "-0.123,")
          .replace("90071992547409.91", "9007199254740.991"),
      ],
    ] as const) {
      const document = openReportCsvDocument({ table, signal: signal() });
      try {
        expect(new TextDecoder().decode((await drain(document)).bytes)).toBe(
          expected,
        );
      } finally {
        document.dispose();
      }
    }
  });
  it("rejects invalid input before returning and malformed Unicode instead of replacing it", async () => {
    expect(() =>
      openReportCsvDocument({ table: {}, signal: signal() }),
    ).toThrow();
    expect(() =>
      openReportCsvDocument({ table: {}, signal: AbortSignal.abort() }),
    ).toThrow();
    const input = textTable("safe");
    input.columns[0]!.label = "\ud800";
    expect(() =>
      openReportCsvDocument({ table: input, signal: signal() }),
    ).toThrow();
    const document = openReportCsvDocument({
      table: textTable("\udfff"),
      signal: signal(),
    });
    await expect(document.read(signal())).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(document.read(signal())).rejects.toMatchObject({
      code: "cancelled",
    });
  });
  it.each(["lifetime", "read", "dispose"] as const)(
    "cancels pending encoding and clears prior loans through %s",
    async (kind) => {
      const lifetime = new AbortController(),
        reading = new AbortController();
      const document = openReportCsvDocument({
        table: textTable("a".repeat(150000)),
        signal: lifetime.signal,
      });
      const first = (await document.read(signal()))!;
      expect(first.some((byte) => byte !== 0)).toBe(true);
      const pending = document.read(reading.signal);
      const rejected = expect(pending).rejects.toMatchObject({
        code: "cancelled",
      });
      if (kind === "lifetime") lifetime.abort();
      else if (kind === "read") reading.abort();
      else document.dispose();
      await rejected;
      expect(first.every((byte) => byte === 0)).toBe(true);
      await expect(document.read(signal())).rejects.toMatchObject({
        code: "cancelled",
      });
    },
  );
  it("clears an outstanding loan on lifetime cancellation or repeated disposal", async () => {
    for (const cancel of [true, false]) {
      const lifetime = new AbortController();
      const document = openReportCsvDocument({
        table: workbookFixtureTable(),
        signal: lifetime.signal,
      });
      const loan = (await document.read(signal()))!;
      if (cancel) lifetime.abort();
      else document.dispose();
      document.dispose();
      expect(loan.every((byte) => byte === 0)).toBe(true);
    }
  });
  it("rejects a pre-cancelled read and concurrent reads without retaining an active source", async () => {
    const document = openReportCsvDocument({
      table: workbookFixtureTable(),
      signal: signal(),
    });
    await expect(document.read(AbortSignal.abort())).rejects.toMatchObject({
      code: "cancelled",
    });
    const concurrent = openReportCsvDocument({
      table: workbookFixtureTable(),
      signal: signal(),
    });
    const first = concurrent.read(signal());
    const rejected = expect(first).rejects.toMatchObject({ code: "cancelled" });
    await expect(concurrent.read(signal())).rejects.toMatchObject({
      code: "invalid_input",
    });
    await rejected;
  });
  it("sanitizes private encoder failures and allocation failures", async () => {
    for (const [error, code] of [
      [new Error("Synthetic private detail"), "recovery_failed"],
      [new RangeError("Synthetic allocation detail"), "recovery_memory"],
    ] as const) {
      const document = openReportCsvDocument({
        table: workbookFixtureTable(),
        signal: signal(),
      });
      vi.spyOn(TextEncoder.prototype, "encodeInto").mockImplementationOnce(
        () => {
          throw error;
        },
      );
      await expect(document.read(signal())).rejects.toMatchObject({ code });
      await expect(document.read(signal())).rejects.toMatchObject({
        code: "cancelled",
      });
    }
  });
  it("recovers every byte through actual streaming age encryption with independent hashes", async () => {
    const identity = await generateX25519Identity(),
      recipient = await identityToRecipient(identity);
    const text = 'Café 👛, "quoted"\r\n'.repeat(18000);
    const expected = new TextEncoder().encode(
      '"Name"\r\n"' + text.replaceAll('"', '""') + '"\r\n',
    );
    const document = openReportCsvDocument({
      table: textTable(text),
      signal: signal(),
    });
    const chunks: Uint8Array[] = [];
    try {
      const receipt = await encryptReportDocument({
        recipient,
        signal: signal(),
        read: document.read,
        async emit(bytes) {
          chunks.push(bytes.slice());
        },
      });
      const decrypt = new Decrypter();
      decrypt.addIdentity(identity);
      const actual = await decrypt.decrypt(
        new Uint8Array(Buffer.concat(chunks)),
      );
      expect(actual).toEqual(expected);
      expect(receipt.plaintextBytes).toBe(expected.length);
      expect(receipt.plaintextSha256).toBe(
        createHash("sha256").update(expected).digest("hex"),
      );
    } finally {
      document.dispose();
    }
  });
});
