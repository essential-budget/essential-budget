import { openReportWorkbookDocument } from "../src/report-workbook.js";
import { openBrowserReportArchive } from "../src/browser-report-archive.js";
import type { ArchiveJobEnvironment } from "../src/browser-archive-job-ports.js";
import {
  workbookFixtureTable,
  workbookFixtureLabels,
} from "../tests/report-workbook-fixture.js";
import {
  prepareExportFixtureKey,
  exportFixtureCheck as check,
} from "./portable-export-fixture.js";
export async function createWorkbookDeliveryFixture(
  environment: ArchiveJobEnvironment,
  job: unknown,
  large: boolean,
  signal: AbortSignal,
) {
  const key = await prepareExportFixtureKey();
  const document = await openReportWorkbookDocument({
    table: workbookFixtureTable(large ? 4096 : 0),
    labels: workbookFixtureLabels,
    signal,
  });
  try {
    return await openBrowserReportArchive(
      environment,
      job,
      {
        key,
        createdAt: "2026-01-01T12:00:00.000Z",
        document: { kind: "xlsx", title: "Synthetic saved report" },
        read: document.read,
      },
      signal,
    );
  } finally {
    document.dispose();
  }
}
export async function verifyWorkbookDeliveryFixture(
  bytes: Uint8Array,
  large: boolean,
) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(new Uint8Array(bytes).buffer);
  check(workbook.worksheets.length === 1, "one saved worksheet");
  const sheet = workbook.worksheets[0]!;
  const extra = large ? 4096 : 0;
  check(
    sheet.name === "Planner" && sheet.rowCount === 6 + extra,
    "complete saved workbook inventory",
  );
  check(
    sheet.getCell("A4").value === "=1+1" &&
      sheet.getCell("A4").type === ExcelJS.ValueType.String,
    "saved formula-looking string",
  );
  check(
    sheet.getCell("B4").value === 0 &&
      sheet.getCell("C4").value === "Jan 2, 2026",
    "saved zero and date",
  );
  check(
    sheet.getCell("A5").value === "_x0041_\rCafé 👛" &&
      sheet.getCell("B5").value === -1.23 &&
      sheet.getCell("C5").value === null,
    "saved escaped text, negative and empty values",
  );
  check(
    sheet.getCell("B6").value === "90071992547409.91" &&
      sheet.getCell("B6").type === ExcelJS.ValueType.String,
    "saved exact large amount",
  );
  for (let index = 0; index < extra; index++)
    check(
      sheet.getCell(`A${index + 7}`).value ===
        `Synthetic ${index} ${(index * 48271).toString(16)}` &&
        sheet.getCell(`B${index + 7}`).value === (index - 2048) / 100,
      "all saved workbook rows",
    );
  return {
    state: "workbook-recovered",
    records: 3 + extra,
    exact: true,
    protectedIdentity: true,
  };
}
