import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  advancePortableRows,
  requirePortableRowsComplete,
  type PortableRows,
} from "../src/portable-rows.js";
import {
  budgetPortableKinds,
  portableManifestSchema,
  portablePartMaxBytes,
} from "../src/portable-manifest.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const digest = "a".repeat(64);
const descriptor = (bytes: Uint8Array, offset = 0, entity = "budget") => ({
  id: id(1),
  kind: "data",
  entity,
  offset,
  rows: [...bytes].filter((byte) => byte === 10).length,
  plaintextBytes: bytes.length,
  plaintextSha256: digest,
  ciphertextBytes: bytes.length + 200,
  ciphertextSha256: digest,
});
const raw = {
  format: "essential-budget-portable-v1",
  contentVersion: 1,
  generationId: id(1),
  sourceId: id(2),
  createdAt: "2026-11-01T00:00:00.000Z",
  scope: "budget",
  currencyLocked: true,
  key: {
    keyId: id(3),
    recipient: "age1" + "q".repeat(58),
    identitySha256: digest,
  },
  firstPage: { id: id(4), ciphertextBytes: 512, ciphertextSha256: digest },
  pageCount: 1,
  partCount: 2,
  imageCount: 0,
  contents: {
    ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
    budget: 1,
    "budget-guard": 1,
  },
};
const manifest = portableManifestSchema.parse(raw);
const encode = (value: string) => new TextEncoder().encode(value);
function feed(bytes: Uint8Array, size: number): PortableRows {
  let state: PortableRows = {};
  for (let offset = 0; offset < bytes.length; offset += size) {
    const part = bytes.subarray(offset, offset + size);
    state = advancePortableRows(state, descriptor(part, offset), part);
  }
  return state;
}
describe("bounded portable logical row framing", () => {
  it("preserves incomplete multibyte prefixes and actual row counts across arbitrary unit boundaries", () => {
    const bytes = encode('{"label":"árbol € 🌲"}\n{"value":2}\n');
    for (const size of [1, 2, 3, 4, 5, 9, bytes.length]) {
      expect(feed(bytes, size).budget).toEqual({
        bytes: bytes.length,
        rows: 2,
        rowBytes: 0,
        pendingUtf8: [],
      });
    }
    const first = new Uint8Array([0xf0, 0x9f]);
    const state = advancePortableRows({}, descriptor(first), first);
    expect(state.budget?.pendingUtf8).toEqual([0xf0, 0x9f]);
    const before = structuredClone(state),
      next = new Uint8Array([0x8c, 0xb2, 10]);
    expect(
      advancePortableRows(state, descriptor(next, 2), next).budget,
    ).toEqual({ bytes: 5, rows: 1, rowBytes: 0, pendingUtf8: [] });
    expect(state).toEqual(before);
  });
  it("matches independently encoded Unicode records over reproducible partitions", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc
            .integer({ min: 0, max: 0x10ffff })
            .filter((value) => value < 0xd800 || value > 0xdfff),
          { maxLength: 60 },
        ),
        fc.integer({ min: 1, max: 17 }),
        (characters, size) => {
          const text =
              JSON.stringify({ label: String.fromCodePoint(...characters) }) +
              "\n",
            bytes = encode(text);
          expect(new TextDecoder("utf-8", { fatal: true }).decode(bytes)).toBe(
            text,
          );
          expect(feed(bytes, size).budget).toEqual({
            bytes: bytes.length,
            rows: 1,
            rowBytes: 0,
            pendingUtf8: [],
          });
        },
      ),
      { seed: 20261101, numRuns: 120 },
    );
  });
  it("rejects malformed UTF-8 even when invalid continuations cross fragment boundaries", () => {
    for (const invalid of [
      [0x80],
      [0xc0, 0xaf],
      [0xc1, 0xbf],
      [0xe0, 0x80, 0x80],
      [0xed, 0xa0, 0x80],
      [0xf0, 0x80, 0x80, 0x80],
      [0xf4, 0x90, 0x80, 0x80],
      [0xf5, 0x80, 0x80, 0x80],
      [0xff],
      [0xc2, 65],
    ]) {
      const bytes = new Uint8Array(invalid);
      expect(() =>
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      ).toThrow();
      for (const size of [1, bytes.length])
        expect(() => feed(bytes, size)).toThrow();
    }
  });
  it("keeps independent entity streams and refuses incomplete final UTF-8 or row boundaries", () => {
    const budget = encode("{}\n"),
      guard = encode('{"currency_locked":true}\n');
    let state = advancePortableRows({}, descriptor(budget), budget);
    state = advancePortableRows(
      state,
      descriptor(guard, 0, "budget-guard"),
      guard,
    );
    expect(() => requirePortableRowsComplete(manifest, state)).not.toThrow();
    expect(() => requirePortableRowsComplete(manifest, {})).toThrow(
      "recovery_invalid",
    );
    for (const bytes of [encode("{}"), new Uint8Array([0xe2, 0x82])]) {
      const incomplete = advancePortableRows({}, descriptor(bytes), bytes);
      expect(() => requirePortableRowsComplete(manifest, incomplete)).toThrow(
        "recovery_invalid",
      );
    }
    expect(() =>
      requirePortableRowsComplete(manifest, {
        ...state,
        "user-settings": state.budget,
      }),
    ).toThrow("recovery_invalid");
    expect(() =>
      requirePortableRowsComplete(manifest, {
        ...state,
        budget: { ...state.budget, pendingUtf8: [0xe2], rowBytes: 1 },
      }),
    ).toThrow("recovery_invalid");
    // Malformed persisted state cannot hide a dangling prefix behind a row boundary.
    expect(() =>
      requirePortableRowsComplete(manifest, {
        ...state,
        budget: { ...state.budget, pendingUtf8: [0xe2] },
      }),
    ).toThrow();
  });
  it("binds actual bytes, offsets and newline accounting and refuses empty records", () => {
    const bytes = encode("{}\n"),
      part = descriptor(bytes);
    for (const patch of [
      { offset: 1 },
      { rows: 0 },
      { rows: 2 },
      { plaintextBytes: 2 },
      { entity: "foreign" },
    ])
      expect(() =>
        advancePortableRows({}, { ...part, ...patch }, bytes),
      ).toThrow();
    expect(() =>
      advancePortableRows(
        {},
        descriptor(new Uint8Array([10])),
        new Uint8Array([10]),
      ),
    ).toThrow("recovery_invalid");
    const shared = new Uint8Array(new SharedArrayBuffer(3));
    shared.set(bytes);
    expect(() => advancePortableRows({}, part, shared)).toThrow(
      "recovery_invalid",
    );
    for (const patch of [
      { rowBytes: 4 },
      { rows: 4 },
      { pendingUtf8: [0xe2] },
      { extra: true },
    ])
      expect(() =>
        advancePortableRows(
          {
            budget: {
              bytes: 3,
              rows: 1,
              rowBytes: 0,
              pendingUtf8: [],
              ...patch,
            },
          },
          descriptor(bytes, 3),
          bytes,
        ),
      ).toThrow();
    expect(() =>
      advancePortableRows(
        { budget: { bytes: 1, rows: 0, rowBytes: 1, pendingUtf8: [65] } },
        descriptor(bytes, 1),
        bytes,
      ),
    ).toThrow("recovery_invalid");
  });
  it("allows a single record larger than one processing unit without retaining its content", () => {
    const first = new Uint8Array(portablePartMaxBytes);
    first.fill(65);
    const initial = advancePortableRows(
      {},
      { ...descriptor(first), rows: 0 },
      first,
    );
    expect(initial.budget?.rowBytes).toBe(portablePartMaxBytes);
    const last = encode("B\n");
    const done = advancePortableRows(
      initial,
      descriptor(last, first.length),
      last,
    );
    expect(done.budget).toEqual({
      bytes: portablePartMaxBytes + 2,
      rows: 1,
      rowBytes: 0,
      pendingUtf8: [],
    });
    expect(JSON.stringify(done).length).toBeLessThan(150);
    const maximum = Number.MAX_SAFE_INTEGER;
    expect(() =>
      advancePortableRows(
        {
          budget: {
            bytes: maximum,
            rows: 0,
            rowBytes: maximum,
            pendingUtf8: [],
          },
        },
        descriptor(last, maximum),
        last,
      ),
    ).toThrow();
  });
  it("uses indexed native bytes instead of caller-supplied iterators or subarray methods", () => {
    class Alternate extends Uint8Array {
      override [Symbol.iterator]() {
        return new Uint8Array([10])[Symbol.iterator]();
      }
      override subarray() {
        return new Uint8Array([255]);
      }
    }
    const bytes = new Alternate([123, 125, 10]);
    expect(
      advancePortableRows({}, descriptor(new Uint8Array([123, 125, 10])), bytes)
        .budget?.rows,
    ).toBe(1);
  });
});
