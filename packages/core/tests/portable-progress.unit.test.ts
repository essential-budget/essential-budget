import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  budgetPortableKinds,
  portableManifestSchema,
  portablePageSchema,
} from "../src/portable-manifest.js";
import {
  startPortableProgress,
  advancePortableProgress,
  isPortableProgressComplete,
  portableProgressSchema,
} from "../src/portable-progress.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const digest = "a".repeat(64);
const link = (n: number) => ({
  id: id(n),
  ciphertextBytes: 512,
  ciphertextSha256: digest,
});
const raw = {
  format: "essential-budget-portable-v1",
  contentVersion: 1,
  generationId: id(1),
  sourceId: id(2),
  createdAt: "2026-10-31T00:00:00.000Z",
  scope: "budget",
  currencyLocked: true,
  key: {
    keyId: id(3),
    recipient: "age1" + "q".repeat(58),
    identitySha256: digest,
  },
  firstPage: link(4),
  pageCount: 2,
  partCount: 3,
  imageCount: 0,
  contents: {
    ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
    budget: 1,
    "budget-guard": 1,
    transaction: 10,
  },
};
const manifest = portableManifestSchema.parse(raw);
const data = {
  kind: "data",
  id: id(6),
  entity: "budget",
  rows: 1,
  offset: 0,
  plaintextBytes: 100,
  plaintextSha256: digest,
  ciphertextBytes: 400,
  ciphertextSha256: digest,
};
const first = portablePageSchema.parse({
  format: "essential-budget-portable-page-v1",
  id: id(4),
  generationId: id(1),
  position: 1,
  nextPage: link(5),
  parts: [data],
});
const second = portablePageSchema.parse({
  ...first,
  id: id(5),
  position: 2,
  nextPage: null,
  parts: [
    { ...data, id: id(7), entity: "budget-guard" },
    { ...data, id: id(8), entity: "transaction", rows: 10 },
  ],
});

describe("bounded portable catalog progress", () => {
  it("walks the exact chain immutably and requires all declared totals", () => {
    const start = startPortableProgress(manifest);
    const before = structuredClone(start);
    expect(isPortableProgressComplete(manifest, start)).toBe(false);
    const middle = advancePortableProgress(manifest, start, first);
    expect(start).toEqual(before);
    expect(middle).toMatchObject({
      nextPage: link(5),
      nextPosition: 2,
      pages: 1,
      parts: 1,
      images: 0,
      contents: { budget: 1 },
    });
    expect(isPortableProgressComplete(manifest, middle)).toBe(false);
    const done = advancePortableProgress(manifest, middle, second);
    expect(portableProgressSchema.safeParse(done).success).toBe(true);
    expect(isPortableProgressComplete(manifest, done)).toBe(true);
    expect(() => advancePortableProgress(manifest, done, second)).toThrow(
      "invalid_input",
    );
    for (const patch of [
      { generationId: id(9) },
      { nextPage: link(9) },
      { nextPosition: 4 },
      { pages: 1 },
      { parts: 2 },
      { images: 1 },
      { contents: { ...done.contents, transaction: 9 } },
      { contents: { ...done.contents, "user-settings": 0 } },
    ])
      expect(isPortableProgressComplete(manifest, { ...done, ...patch })).toBe(
        false,
      );
    const missing = { ...done, contents: { budget: 1, "budget-guard": 1 } };
    expect(isPortableProgressComplete(manifest, missing)).toBe(false);
  });
  it("rejects stale generations, wrong position, wrong page and prematurely closed chains", () => {
    const start = startPortableProgress(manifest);
    for (const patch of [
      { generationId: id(9) },
      { nextPosition: 2 },
      { nextPage: link(9) },
      { nextPage: null },
    ])
      expect(() =>
        advancePortableProgress(manifest, { ...start, ...patch }, first),
      ).toThrow("invalid_input");
    expect(() => advancePortableProgress(manifest, start, second)).toThrow(
      "invalid_input",
    );
  });
  it("rejects totals that overflow or exceed the manifest across individually valid pages", () => {
    const middle = advancePortableProgress(
      manifest,
      startPortableProgress(manifest),
      first,
    );
    for (const patch of [
      { parts: 2 },
      { contents: { transaction: 1 } },
      { contents: { "user-settings": 1 } },
      { contents: { transaction: Number.MAX_SAFE_INTEGER } },
      { images: 1 },
    ])
      expect(() =>
        advancePortableProgress(manifest, { ...middle, ...patch }, second),
      ).toThrow("invalid_input");
  });
  it("counts each immutable image separately from its file-object data row", () => {
    const withImage = portableManifestSchema.parse({
      ...raw,
      partCount: 4,
      imageCount: 1,
      contents: { ...raw.contents, transaction: 0, "file-object": 1 },
    });
    const part = {
      kind: "image",
      id: id(10),
      objectId: id(11),
      plaintextBytes: 100,
      plaintextSha256: digest,
      ciphertextBytes: 400,
      ciphertextSha256: digest,
      metadata: {
        mimeType: "image/png",
        byteSize: 100,
        sha256: digest,
        width: 1,
        height: 1,
      },
    };
    const end = portablePageSchema.parse({
      ...second,
      parts: [
        { ...data, id: id(7), entity: "budget-guard" },
        { ...data, id: id(8), entity: "file-object" },
        part,
      ],
    });
    const result = advancePortableProgress(
      withImage,
      advancePortableProgress(
        withImage,
        startPortableProgress(withImage),
        first,
      ),
      end,
    );
    expect(result.images).toBe(1);
    expect(isPortableProgressComplete(withImage, result)).toBe(true);
  });
  it("admits a large record across bounded fragments and rejects byte gaps or overlaps", () => {
    const large = portableManifestSchema.parse({
      ...raw,
      partCount: 4,
      contents: { ...raw.contents, transaction: 1 },
    });
    const begin = portablePageSchema.parse({
      ...first,
      parts: [
        data,
        {
          ...data,
          id: id(12),
          entity: "transaction",
          rows: 0,
          plaintextBytes: 4194304,
          ciphertextBytes: 4198400,
        },
      ],
    });
    const end = portablePageSchema.parse({
      ...second,
      parts: [
        { ...data, id: id(7), entity: "budget-guard" },
        { ...data, id: id(8), entity: "transaction", rows: 1, offset: 4194304 },
      ],
    });
    const middle = advancePortableProgress(
      large,
      startPortableProgress(large),
      begin,
    );
    expect(middle.contents.transaction).toBe(0);
    const done = advancePortableProgress(large, middle, end);
    expect(done.bytes.transaction).toBe(4194404);
    expect(isPortableProgressComplete(large, done)).toBe(true);
    for (const offset of [0, 4194303, 4194305]) {
      const incorrect = portablePageSchema.parse({
        ...end,
        parts: end.parts.map((part) =>
          part.kind === "data" && part.entity === "transaction"
            ? { ...part, offset }
            : part,
        ),
      });
      expect(() => advancePortableProgress(large, middle, incorrect)).toThrow(
        "invalid_input",
      );
    }
  });
  it("preserves independently specified totals under arbitrary positive row partitioning", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100000 }),
        fc.integer({ min: 1, max: 100000 }),
        (a, b) => {
          const source = portableManifestSchema.parse({
            ...raw,
            partCount: 4,
            contents: { ...raw.contents, transaction: a + b },
          });
          const begin = portablePageSchema.parse({
            ...first,
            parts: [
              data,
              { ...data, id: id(12), entity: "transaction", rows: a },
            ],
          });
          const end = portablePageSchema.parse({
            ...second,
            parts: [
              { ...data, id: id(7), entity: "budget-guard" },
              {
                ...data,
                id: id(8),
                entity: "transaction",
                rows: b,
                offset: 100,
              },
            ],
          });
          const result = advancePortableProgress(
            source,
            advancePortableProgress(
              source,
              startPortableProgress(source),
              begin,
            ),
            end,
          );
          expect(result.contents.transaction).toBe(a + b);
          expect(isPortableProgressComplete(source, result)).toBe(true);
        },
      ),
      { seed: 10503, numRuns: 100 },
    );
  });
});
