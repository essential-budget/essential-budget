import { afterEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { ZipReader, Uint8ArrayReader, TextWriter } from "@zip.js/zip.js";
import { openReportWorkbookDocument } from "../src/report-workbook.js";
import {
  workbookFixtureLabels as labels,
  workbookFixtureTable as table,
} from "./report-workbook-fixture.js";
const control = vi.hoisted<{ write: (() => Promise<ArrayBuffer>) | undefined }>(
  () => ({ write: undefined }),
);
vi.mock("exceljs", async (importOriginal) => {
  const actual = await importOriginal<{ default: typeof ExcelJS }>();
  return {
    ...actual,
    default: {
      ...actual.default,
      Workbook: class extends actual.default.Workbook {
        constructor() {
          super();
          if (control.write) this.xlsx.writeBuffer = control.write;
        }
      },
    },
  };
});
afterEach(() => {
  control.write = undefined;
  vi.restoreAllMocks();
});
const fresh = () => new AbortController().signal;
async function collect(
  source: Awaited<ReturnType<typeof openReportWorkbookDocument>>,
) {
  const bytes = new Uint8Array(source.byteLength);
  let offset = 0;
  for (;;) {
    const next = await source.read(fresh());
    if (next === null) break;
    expect(next.length).toBeLessThanOrEqual(65536);
    bytes.set(next, offset);
    offset += next.length;
  }
  expect(offset).toBe(bytes.length);
  return bytes;
}
describe("owned report workbook document", () => {
  it.each([0, 4096])(
    "writes and independently inspects complete %s-row workbooks",
    async (extra) => {
      const source = await openReportWorkbookDocument({
        table: table(extra),
        labels,
        signal: fresh(),
      });
      try {
        if (extra) expect(source.byteLength).toBeGreaterThan(65536);
        const bytes = await collect(source);
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(bytes.buffer);
        expect(workbook.worksheets).toHaveLength(1);
        const sheet = workbook.worksheets[0]!;
        expect(sheet.name).toBe("Planner");
        expect(sheet.rowCount).toBe(6 + extra);
        expect(sheet.getRow(1).values).toEqual([
          undefined,
          "Flow",
          "Amount",
          "Date",
        ]);
        expect(sheet.getCell("A1").fill).toMatchObject({
          fgColor: { argb: "FF4682B4" },
        });
        expect(sheet.getCell("A2").value).toBe("January");
        expect(sheet.getCell("A3").value).toEqual({
          richText: [
            {
              text: "Income: $1.00",
              font: { bold: true, color: { argb: "FF000000" } },
            },
            {
              text: " | Expenses: -$2.00",
              font: { bold: true, color: { argb: "FF000000" } },
            },
            {
              text: " | Difference: -$1.00",
              font: { bold: true, color: { argb: "FFFF0000" } },
            },
          ],
        });
        expect(sheet.getCell("A4").value).toBe("=1+1");
        expect(sheet.getCell("A4").type).toBe(ExcelJS.ValueType.String);
        expect(sheet.getCell("B4").value).toBe(0);
        expect(sheet.getCell("C4").value).toBe("Jan 2, 2026");
        expect(sheet.getCell("A5").value).toBe("_x0041_\rCafé 👛");
        expect(sheet.getCell("B5").value).toBe(-1.23);
        expect(sheet.getCell("B5").font.color?.argb).toBe("FFFF0000");
        expect(sheet.getCell("C5").value).toBeNull();
        expect(sheet.getCell("A6").type).toBe(ExcelJS.ValueType.String);
        expect(sheet.getCell("B6").value).toBe("90071992547409.91");
        expect(sheet.getCell("B6").numFmt).toBe("@");
        for (let index = 0; index < extra; index++) {
          expect(sheet.getCell(`A${index + 7}`).value).toBe(
            `Synthetic ${index} ${(index * 48271).toString(16)}`,
          );
          expect(sheet.getCell(`B${index + 7}`).value).toBe(
            (index - 2048) / 100,
          );
        }
        const zip = new ZipReader(new Uint8ArrayReader(bytes), {
          checkSignature: true,
        });
        try {
          const entries = await zip.getEntries();
          expect(
            entries.some((e) => /externalLinks|vbaProject/.test(e.filename)),
          ).toBe(false);
          for (const entry of entries) {
            if (entry.directory || !entry.filename.endsWith(".xml")) continue;
            const xml = await entry.getData(new TextWriter());
            expect(xml).not.toMatch(/<f(?:\s|>)/);
            expect(xml).not.toContain("<hyperlink");
            expect(xml).not.toContain("<conditionalFormatting");
          }
          const entry = entries.find(
            (e) => e.filename === "xl/sharedStrings.xml",
          );
          if (!entry || entry.directory) throw Error("Missing strings");
          const xml = await entry.getData(new TextWriter());
          expect(xml).toContain("_x005F_x0041__x000D_Café 👛");
        } finally {
          await zip.close();
          bytes.fill(0);
        }
      } finally {
        source.dispose();
      }
    },
  );
  it("captures inputs, styles one-column sections and writes empty History headings", async () => {
    const input = table();
    input.columns = input.columns.slice(0, 1);
    input.rows = input.rows.filter((r) => r.kind === "section");
    const text = { ...labels };
    const pending = openReportWorkbookDocument({
      table: input,
      labels: text,
      signal: fresh(),
    });
    input.rows.length = 0;
    text.worksheet = "Changed";
    const source = await pending;
    try {
      const bytes = await collect(source);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(bytes.buffer);
      const sheet = workbook.worksheets[0]!;
      expect(sheet.name).toBe("Planner");
      expect(sheet.rowCount).toBe(3);
      expect(sheet.getCell("A2").border.top?.style).toBe("thin");
      expect(sheet.getCell("A3").border.bottom?.style).toBe("thin");
      expect(sheet.getCell("A3").fill).toMatchObject({
        fgColor: { argb: "FFCCCCCC" },
      });
      bytes.fill(0);
    } finally {
      source.dispose();
    }
    const empty = { ...table(), source: "history", rows: [] };
    const history = await openReportWorkbookDocument({
      table: empty,
      labels: { ...labels, worksheet: "Historial" },
      signal: fresh(),
    });
    try {
      const bytes = await collect(history);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(bytes.buffer);
      expect(workbook.worksheets[0]!.rowCount).toBe(1);
      bytes.fill(0);
    } finally {
      history.dispose();
    }
  });
  it("clears consumed loans, disposal and cancellation without releasing future bytes", async () => {
    for (const mode of ["dispose", "lifetime", "read"] as const) {
      const owner = new AbortController();
      const source = await openReportWorkbookDocument({
        table: table(4096),
        labels,
        signal: owner.signal,
      });
      const first = await source.read(fresh());
      expect(first?.some((x) => x !== 0)).toBe(true);
      const second = await source.read(fresh());
      expect(first?.every((x) => x === 0)).toBe(true);
      expect(second?.some((x) => x !== 0)).toBe(true);
      if (mode === "dispose") source.dispose();
      else if (mode === "lifetime") owner.abort();
      else {
        const readOwner = new AbortController();
        readOwner.abort();
        await expect(source.read(readOwner.signal)).rejects.toMatchObject({
          code: "cancelled",
        });
      }
      expect(second?.every((x) => x === 0)).toBe(true);
      await expect(source.read(fresh())).rejects.toMatchObject({
        code: "cancelled",
      });
      source.dispose();
    }
  });
  it("rejects invalid input and pre-cancelled work before calling the workbook writer", async () => {
    control.write = vi.fn(async () => new ArrayBuffer(1));
    const input = table();
    input.rows = [
      {
        kind: "record",
        id: "control",
        cells: [
          { kind: "text", value: "bad\u0000text" },
          { kind: "money", value: 1 },
          null,
        ],
      },
    ];
    for (const value of [null, {}, input])
      await expect(
        openReportWorkbookDocument({ table: value, labels, signal: fresh() }),
      ).rejects.toMatchObject({ code: "invalid_input" });
    const owner = new AbortController();
    owner.abort();
    await expect(
      openReportWorkbookDocument({
        table: table(),
        labels,
        signal: owner.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(control.write).not.toHaveBeenCalled();
  });
  it("cancels at a bounded row yield before asking the library to serialize", async () => {
    control.write = vi.fn(async () => new ArrayBuffer(1));
    const owner = new AbortController();
    const pending = openReportWorkbookDocument({
      table: table(4096),
      labels,
      signal: owner.signal,
    });
    setTimeout(() => owner.abort(), 0);
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    expect(control.write).not.toHaveBeenCalled();
  });
  it("clears a late workbook buffer after cancellation and sanitizes library failures", async () => {
    let release!: (value: ArrayBuffer) => void;
    control.write = vi.fn(
      () =>
        new Promise<ArrayBuffer>((resolve) => {
          release = resolve;
        }),
    );
    const owner = new AbortController();
    const pending = openReportWorkbookDocument({
      table: table(),
      labels,
      signal: owner.signal,
    });
    await vi.waitFor(() => expect(control.write).toHaveBeenCalledOnce());
    owner.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    const late = new Uint8Array(100).fill(7);
    release(late.buffer);
    await vi.waitFor(() => expect(late.every((x) => x === 0)).toBe(true));
    for (const write of [
      async () => new ArrayBuffer(0),
      async () => {
        throw Error("private library diagnostic");
      },
    ]) {
      control.write = write;
      await expect(
        openReportWorkbookDocument({ table: table(), labels, signal: fresh() }),
      ).rejects.toEqual({
        code: "recovery_failed",
        parameters: {},
        retryable: false,
      });
    }
  });
});
