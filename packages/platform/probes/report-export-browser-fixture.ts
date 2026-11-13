import {
  createBrowserReportExportWorker,
  type ReportExportWorkerPort,
} from "../src/browser-report-export-worker.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import { platformError } from "@essential-budget/core/errors";
import { csvDeliveryFixtureTable } from "./report-csv-fixture.js";
import {
  workbookFixtureTable,
  workbookFixtureLabels,
} from "../tests/report-workbook-fixture.js";
import {
  prepareExportFixtureKey,
  exportFixtureId as id,
  exportFixtureCheck as check,
} from "./portable-export-fixture.js";
import { assertExportJobAbsent } from "./portable-export-browser-fixture.js";

/** Synthetic feature capture only. This runs the production parent and the actual
 * Vite-built Worker; database read authorization belongs to mounted app checks. */
export async function runProductionReportFixture(input: {
  runId: string;
  kind: "csv" | "xlsx";
  large: boolean;
  signal: AbortSignal;
  createWorker(): ReportExportWorkerPort;
  deliver: Parameters<
    ReturnType<typeof createBrowserReportExportWorker>["run"]
  >[3];
}) {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id(20), mode: "hosted" });
  const context = scope.bind(connection, {
    state: "ready",
    mode: "hosted",
    instanceId: id(21),
    user: { id: id(22), email: null },
    instanceRole: "member",
    preferences: {
      language: "en",
      formatLocale: "en-US",
      appearance: "device",
    },
    timezone: "UTC",
    selectedBudgetId: null,
    localRecoveryRequired: false,
    welcomeComplete: false,
    scopeRevision: 0,
    budgets: [],
  });
  try {
    const material = await prepareExportFixtureKey();
    const table =
      input.kind === "csv"
        ? csvDeliveryFixtureTable(input.large)
        : workbookFixtureTable(input.large ? 4096 : 0);
    table.title = "Synthetic saved report";
    const parent = createBrowserReportExportWorker({
      connection,
      scope,
      captureRead() {
        return {
          signal: input.signal,
          assertActive() {
            if (input.signal.aborted) throw platformError("cancelled");
          },
          dispose() {},
        };
      },
      createWorker: input.createWorker,
      createChannel: () => new MessageChannel(),
      createId: () => input.runId,
      now: Date.now,
    });
    const result = await parent.run(
      context,
      {
        kind: input.kind,
        budgetId: id(23),
        scopeRevision: 1,
        table,
        ...(input.kind === "xlsx" ? { labels: workbookFixtureLabels } : {}),
      },
      material,
      input.deliver,
      { signal: input.signal },
    );
    check(result.cleanup === "complete", "production report cleanup confirmed");
    await assertExportJobAbsent(input.runId);
    return { state: result.delivery, cleanup: true };
  } finally {
    scope.clear();
  }
}
