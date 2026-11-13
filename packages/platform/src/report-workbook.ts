import { ZodError } from "zod";
import { prepareReportWorkbook } from "@essential-budget/core/report-workbook";
import { DomainError } from "@essential-budget/core/primitives";
import { platformError } from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";
import type { Row, Worksheet } from "exceljs";

function heading(row: Row) {
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.alignment = { horizontal: "center", vertical: "middle" };
  row.height = 25;
  row.eachCell((cell) => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF4682B4" },
    };
    cell.border = {
      top: { style: "thin" },
      left: { style: "thin" },
      bottom: { style: "thin" },
      right: { style: "thin" },
    };
  });
}
function section(
  sheet: Worksheet,
  row: Row,
  columns: number,
  edge: "top" | "bottom",
) {
  row.font = { bold: true, color: { argb: "FF000000" } };
  row.alignment = { horizontal: "left", vertical: "middle" };
  row.height = 15;
  if (columns > 1) sheet.mergeCells(row.number, 1, row.number, columns);
  row.eachCell((cell) => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFCCCCCC" },
    };
    cell.border = {
      left: { style: "thin" },
      right: { style: "thin" },
      [edge]: { style: "thin" },
    };
  });
}

/** Disposable Worker only. ExcelJS's browser writer holds the complete workbook
 * in memory. Consume each <=64 KiB plaintext loan before asking for the next,
 * encrypt without plaintext staging, always dispose, then terminate the Worker.
 * This internal source never grants download permission or publishes a file. */
export async function openReportWorkbookDocument(input: {
  table: unknown;
  labels: unknown;
  signal: AbortSignal;
  progress?(): void;
}) {
  const signal = input.signal;
  const progress = input.progress?.bind(input);
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  let loan: Uint8Array<ArrayBuffer> | undefined;
  let closed = false;
  function dispose() {
    closed = true;
    bytes?.fill(0);
    bytes = undefined;
    loan?.fill(0);
    loan = undefined;
    signal.removeEventListener("abort", dispose);
  }
  function active() {
    if (closed || signal.aborted) throw platformError("cancelled");
  }
  function currentBytes() {
    active();
    if (!bytes) throw platformError("cancelled");
    return bytes;
  }
  signal.addEventListener("abort", dispose, { once: true });
  try {
    active();
    const prepared = prepareReportWorkbook(input.table, input.labels);
    const { default: ExcelJS } = await interruptible(import("exceljs"), signal);
    active();
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "";
    workbook.lastModifiedBy = "";
    workbook.created = new Date("1980-01-01T00:00:00.000Z");
    workbook.modified = new Date("1980-01-01T00:00:00.000Z");
    const sheet = workbook.addWorksheet(prepared.worksheet);
    sheet.columns = prepared.widths.map((width) => ({ width }));
    heading(sheet.addRow(prepared.headers));
    let count = 0;
    for (const row of prepared.rows) {
      active();
      if (row.kind === "section") {
        section(
          sheet,
          sheet.addRow([row.label]),
          prepared.headers.length,
          "top",
        );
        const totals = sheet.addRow([]);
        totals.getCell(1).value = {
          richText: row.totals.map((part) => ({
            text: part.text,
            font: {
              bold: true,
              color: { argb: part.negative ? "FFFF0000" : "FF000000" },
            },
          })),
        };
        section(sheet, totals, prepared.headers.length, "bottom");
      } else {
        const record = sheet.addRow(row.cells.map((cell) => cell.value));
        row.cells.forEach((value, index) => {
          const cell = record.getCell(index + 1);
          cell.numFmt = value.numFmt;
          if (value.negative) cell.font = { color: { argb: "FFFF0000" } };
        });
      }
      // Yield at a bounded amount of synchronous library work so cancellation
      // messages can be processed; the owning window can also terminate us.
      if (++count % 256 === 0) {
        progress?.();
        await interruptible(
          new Promise<void>((resolve) => setTimeout(resolve, 0)),
          signal,
        );
      }
    }
    bytes = await interruptible(
      workbook.xlsx.writeBuffer().then((result: unknown) => {
        let produced: Uint8Array<ArrayBuffer>;
        if (
          result instanceof Uint8Array &&
          result.buffer instanceof ArrayBuffer
        )
          produced = new Uint8Array(
            result.buffer,
            result.byteOffset,
            result.byteLength,
          );
        else if (result instanceof ArrayBuffer)
          produced = new Uint8Array(result);
        else throw platformError("recovery_failed");
        if (closed || signal.aborted) {
          produced.fill(0);
          throw platformError("cancelled");
        }
        if (!produced.length) throw platformError("recovery_failed");
        return produced;
      }),
      signal,
    );
    active();
    const byteLength = currentBytes().length;
    let offset = 0;
    return {
      byteLength,
      async read(
        readSignal: AbortSignal,
      ): Promise<Uint8Array<ArrayBuffer> | null> {
        if (readSignal.aborted) dispose();
        active();
        loan?.fill(0);
        loan = undefined;
        if (offset === byteLength) return null;
        const end = Math.min(offset + 65536, byteLength);
        const owned = currentBytes();
        loan = owned.slice(offset, end);
        owned.fill(0, offset, end);
        offset = end;
        return loan;
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw platformError(
      signal.aborted
        ? "cancelled"
        : error instanceof ZodError
          ? "invalid_input"
          : error instanceof DomainError
            ? error.code
            : "recovery_failed",
    );
  }
}
