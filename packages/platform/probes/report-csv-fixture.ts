import { openReportCsvDocument } from "../src/report-csv.js";
import { openBrowserReportArchive } from "../src/browser-report-archive.js";
import type { ArchiveJobEnvironment } from "../src/browser-archive-job-ports.js";
import { workbookFixtureTable } from "../tests/report-workbook-fixture.js";
import {
  prepareExportFixtureKey,
  exportFixtureCheck as check,
} from "./portable-export-fixture.js";

export async function createCsvDeliveryFixture(
  environment: ArchiveJobEnvironment,
  job: unknown,
  large: boolean,
  signal: AbortSignal,
) {
  const key = await prepareExportFixtureKey();
  const table = csvDeliveryFixtureTable(large);
  const document = openReportCsvDocument({ table, signal });
  try {
    return await openBrowserReportArchive(
      environment,
      job,
      {
        key,
        createdAt: "2026-01-01T12:00:00.000Z",
        document: { kind: "csv", title: "Synthetic saved report" },
        read: document.read,
      },
      signal,
    );
  } finally {
    document.dispose();
  }
}

export function csvDeliveryFixtureTable(large: boolean) {
  const table = workbookFixtureTable(large ? 4096 : 0);
  if (large) {
    table.formatLocale = "es-ES";
    table.rows.push({
      kind: "record",
      id: "wide",
      cells: [
        { kind: "text", value: 'Café 👛, "quoted"\r\n'.repeat(60000) },
        null,
        null,
      ],
    });
  }
  return table;
}

export function verifyCsvDeliveryFixture(bytes: Uint8Array, large: boolean) {
  let expected =
    '"Flow","Amount","Date"\r\n' +
    '"\'=1+1",0.00,"' +
    (large ? "2 ene 2026" : "Jan 2, 2026") +
    '"\r\n' +
    '"_x0041_\rCafé 👛",-1.23,\r\n' +
    '"https://example.test",90071992547409.91,\r\n';
  if (large) {
    for (let index = 0; index < 4096; index++)
      expected += `"Synthetic ${index} ${(index * 48271).toString(16)}",${((index - 2048) / 100).toFixed(2)},"1 feb 2026"\r\n`;
    expected += '"' + 'Café 👛, ""quoted""\r\n'.repeat(60000) + '",,\r\n';
  }
  check(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes) === expected,
    "all saved UTF-8 CSV records and exact values",
  );
  check(bytes[0] === 34, "no byte order mark");
  return {
    state: "csv-recovered",
    records: large ? 4100 : 3,
    exact: true,
    protectedIdentity: true,
  };
}
