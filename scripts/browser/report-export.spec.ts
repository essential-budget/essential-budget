import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { expect, type Page } from "@playwright/test";
import { z } from "zod";
import { test, origins, gateways } from "./pwa-app-fixture.js";
import { toolbarControl } from "./toolbar-fixture.js";
import { createOnboardingFixture } from "./onboarding-fixture.js";
import { commonEn, commonEs } from "../../packages/core/src/catalogs.js";
import { budget, claims, id, json } from "../tests/mutation-fixture.js";
import { recoverReportDocumentFixture } from "../../packages/platform/probes/report-document-recovery-fixture.js";
import { exportFixturePassphrase } from "../../packages/platform/probes/portable-export-fixture.js";

declare const window: Pick<EventTarget, "dispatchEvent">;
declare const navigator: {
  serviceWorker: { controller: object | null };
  storage: {
    getDirectory(): Promise<{
      getDirectoryHandle(
        name: string,
      ): Promise<{ keys(): AsyncIterableIterator<string> }>;
    }>;
  };
};
type Language = "en" | "es";
type Source = "planner" | "history";
const zeroName = '=Report "Café"\rline';
const exactName = "Report exact";
const maxMinor = 9007199254740991;
test.use({
  syntheticGateway: true,
  timezoneId: "America/New_York",
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
});
let state: Awaited<ReturnType<typeof createOnboardingFixture>> | undefined;
let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.clock.setFixedTime(new Date("2026-11-08T12:00:00.000Z"));
});
test.afterEach(async ({ context }) => {
  try {
    expect(errors).toEqual([]);
    expect(state?.failures ?? []).toEqual([]);
    expect(gateways.get(context)?.failures).toEqual([]);
  } finally {
    state?.release();
    await state?.dispose();
    state = undefined;
  }
});
const modal = (page: Page) =>
  page.locator("ion-modal.report-export-dialog.show-modal");
async function seed(source: Source, language: Language, large = false) {
  state = await createOnboardingFixture(language, true);
  await state.query(`UPDATE public.budgets SET currency='USD' WHERE id='${budget}';
    UPDATE public.user_settings SET timezone='America/New_York' WHERE user_id='${id(1)}';
    INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES ('${id(30)}','${budget}','Checking','checking',0,1);
    INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES ('${id(40)}','${budget}','Income','income',1),('${id(41)}','${budget}','Food','expense',2);
    INSERT INTO public.flows(id,budget_id,account_id,category_id,name,sort_order) VALUES
    ('${id(50)}','${budget}','${id(30)}','${id(40)}',(${json(zeroName)} #>> '{}'),1),
    ('${id(51)}','${budget}','${id(30)}','${id(40)}','${exactName}',2),
    ('${id(52)}','${budget}','${id(30)}','${id(41)}','Hidden expense',3);
    INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
    ('${id(60)}','${budget}','${id(50)}',0,'one-time','2026-11-08'),
    ('${id(61)}','${budget}','${id(51)}',${maxMinor},'one-time','2026-11-08'),
    ('${id(62)}','${budget}','${id(52)}',1250,'one-time','2026-11-08');SELECT to_jsonb(true);`);
  if (source === "history") {
    await state.query(`BEGIN;${claims()}
      SELECT public.fn_resolution_mutate(jsonb_build_object('command','occurrence.resolve','requestId',gen_random_uuid(),'budgetId','${budget}','flowId',v.flow_id,'scheduleId',v.schedule_id,'position',1,'expectedFlowVersion',1,'paidDate',NULL))
      FROM (VALUES ('${id(50)}','${id(60)}'),('${id(51)}','${id(61)}'),('${id(52)}','${id(62)}')) v(flow_id,schedule_id);
      COMMIT;UPDATE public.flows SET name='Renamed live flow' WHERE id='${id(50)}';SELECT to_jsonb(true);`);
    if (large)
      await state.query(`INSERT INTO public.history(id,budget_id,flow_id,schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot,created_at,updated_at)
      SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,budget_id,NULL,('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,1,status,due_date,pay_on_date,'Archived report '||n,CASE WHEN n=2103 THEN ${maxMinor} ELSE n-1000 END,account_snapshot,category_snapshot,jsonb_set(schedule_snapshot,'{id}',to_jsonb('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))),created_at,updated_at
      FROM public.history CROSS JOIN generate_series(1000,2103) n WHERE flow_id='${id(51)}';SELECT to_jsonb(true);`);
  }
  await state.query(
    `UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
  );
}
async function connect(
  page: Page,
  origin: string,
  source: Source,
  expectedRows?: number,
) {
  const realtime = await state!.connect(
    page,
    origin,
    `/budgets/${budget}/${source}`,
  );
  const grid = page.locator(
    source === "planner" ? ".planner-grid" : ".history-grid",
  );
  if (expectedRows !== undefined)
    await expect(grid.getByRole("grid")).toHaveAttribute(
      "aria-rowcount",
      String(expectedRows),
      { timeout: 10000 },
    );
  else await expect(grid).toContainText(exactName);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  return realtime;
}
async function search(page: Page, language: Language, value: string) {
  const labels = language === "en" ? commonEn : commonEs;
  await page
    .locator("ion-header")
    .getByRole("button", { name: labels.search, exact: true })
    .click();
  await page
    .getByRole("searchbox", { name: labels.searchBar, exact: true })
    .fill(value);
}
async function hideAccount(page: Page, language: Language) {
  const labels = language === "en" ? commonEn : commonEs;
  await (
    await toolbarControl(page, labels.gridSettings, labels.moreOptions)
  ).click();
  const settings = page.locator("ion-modal.grid-settings-dialog.show-modal");
  await settings
    .getByRole("checkbox", { name: labels.gridAccount, exact: true })
    .click();
  await settings
    .getByRole("button", { name: labels.close, exact: true })
    .click();
  await expect(settings).toHaveCount(0);
}
async function prepare(page: Page, language: Language, kind: "csv" | "xlsx") {
  const labels = language === "en" ? commonEn : commonEs;
  const action = await toolbarControl(
    page,
    labels.reportExportTitle,
    labels.moreOptions,
  );
  await expect(action).toBeEnabled();
  await action.click();
  await expect(modal(page)).toBeVisible();
  await expect(modal(page)).toContainText(labels.reportExportScope);
  if (kind === "csv") {
    await modal(page).locator("ion-select").click();
    await page
      .locator("ion-popover")
      .getByRole("radio", { name: labels.reportExportCsv, exact: true })
      .click();
    await expect(modal(page).locator("ion-select")).toHaveJSProperty(
      "value",
      "csv",
    );
    await expect(page.locator("ion-popover")).toHaveCount(0);
  }
  await modal(page)
    .getByLabel(labels.reportExportPassphrase, { exact: true })
    .fill(exportFixturePassphrase);
  await modal(page)
    .getByLabel(labels.reportExportConfirm, { exact: true })
    .fill(exportFixturePassphrase);
  await expect(
    modal(page).getByRole("button", {
      name: labels.reportExportCreate,
      exact: true,
    }),
  ).toBeDisabled();
  await modal(page)
    .getByRole("checkbox", { name: labels.recoveryIndependent, exact: true })
    .click();
  await expect(
    modal(page).getByRole("checkbox", {
      name: labels.recoveryIndependent,
      exact: true,
    }),
  ).toBeChecked();
  await expect(
    modal(page).getByRole("button", {
      name: labels.reportExportCreate,
      exact: true,
    }),
  ).toBeEnabled();
  await modal(page)
    .getByRole("button", { name: labels.reportExportCreate, exact: true })
    .click();
  await expect(
    modal(page).getByLabel(labels.reportExportPassphrase, { exact: true }),
  ).toHaveCount(0);
  await expect(
    modal(page).getByRole("link", {
      name: labels.reportExportSave,
      exact: true,
    }),
  ).toBeVisible({ timeout: 20000 });
}
async function stagingEmpty(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          try {
            const root = await navigator.storage.getDirectory();
            const directory = await root.getDirectoryHandle(
              "essential-budget-archive-staging-v1",
            );
            const keys = [];
            for await (const key of directory.keys()) keys.push(key);
            return keys;
          } catch (error) {
            if (error instanceof DOMException && error.name === "NotFoundError")
              return [];
            throw error;
          }
        }),
      { timeout: 10000 },
    )
    .toEqual([]);
}
const parser = String.raw`import sys,io,csv,json,zipfile,xml.etree.ElementTree as E,re
data=sys.stdin.buffer.read()
if sys.argv[1]=='csv':
 rows=list(csv.reader(io.StringIO(data.decode('utf-8'),newline='')))
else:
 with zipfile.ZipFile(io.BytesIO(data)) as z:
  assert z.testzip() is None
  ns={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
  decode=lambda s:re.sub(r'_x([0-9A-Fa-f]{4})_',lambda m:chr(int(m[1],16)),s)
  text=lambda e:decode(''.join(e.itertext()))
  shared=[text(e) for e in E.fromstring(z.read('xl/sharedStrings.xml')).findall('s:si',ns)] if 'xl/sharedStrings.xml' in z.namelist() else []
  sheet=E.fromstring(z.read('xl/worksheets/sheet1.xml'))
  assert not sheet.findall('.//s:f',ns)
  rows=[]
  for row in sheet.findall('s:sheetData/s:row',ns):
   values=[]
   for cell in row.findall('s:c',ns):
    col=0
    for letter in re.match('[A-Z]+',cell.attrib['r'])[0]:col=col*26+ord(letter)-64
    while len(values)<col:values.append('')
    value=cell.find('s:v',ns)
    values[col-1]=shared[int(value.text)] if cell.attrib.get('t')=='s' else text(cell.find('s:is',ns)) if cell.attrib.get('t')=='inlineStr' else value.text if value is not None else ''
   rows.append(values)
print(json.dumps(rows,ensure_ascii=False))`;
async function savedRows(
  page: Page,
  language: Language,
  kind: "csv" | "xlsx",
  source: Source,
) {
  const labels = language === "en" ? commonEn : commonEs;
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    modal(page)
      .getByRole("link", { name: labels.reportExportSave, exact: true })
      .click(),
  ]);
  expect(download.suggestedFilename()).toBe("essential-budget-report.zip");
  const path = await download.path();
  if (!path) throw new Error("Saved report missing");
  expect(await download.failure()).toBeNull();
  const recovered = await recoverReportDocumentFixture(
    new Uint8Array(await readFile(path)),
    exportFixturePassphrase,
  );
  try {
    expect(recovered.manifest.document).toMatchObject({
      kind,
      title: labels[source],
    });
    const parsed = spawnSync("python3", ["-c", parser, kind], {
      input: recovered.document,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      timeout: 10000,
    });
    expect(parsed.status).toBe(0);
    const rows = z.array(z.array(z.string())).parse(JSON.parse(parsed.stdout));
    await expect(modal(page)).toContainText(labels.reportExportComplete);
    await expect(
      modal(page).getByText(labels.reportExportCleanup, { exact: true }),
    ).toHaveCount(0);
    await stagingEmpty(page);
    return rows;
  } finally {
    recovered.document.fill(0);
    await download.delete();
  }
}
for (const language of ["en", "es"] as const)
  for (const source of ["planner", "history"] as const)
    for (const kind of ["csv", "xlsx"] as const)
      test(`${language} ${source} viewer report export ${kind} preserves filtered values and visible columns`, async ({
        page,
        context,
      }) => {
        const labels = language === "en" ? commonEn : commonEs;
        await seed(source, language);
        await connect(page, origins.get(context)!, source);
        if (kind === "xlsx") {
          await page.goto(`${origins.get(context)!}/user/settings`);
          await page
            .locator("#date-format")
            .getByRole("button", {
              name: language === "en" ? "Date Format" : "Formato de fecha",
              exact: true,
            })
            .click();
          const settings = page.locator("ion-modal.selection-modal.show-modal");
          await settings
            .getByRole("button", {
              name:
                language === "en"
                  ? "Long (January 15, 2025)"
                  : "Largo (15 de enero de 2025)",
              exact: true,
            })
            .click();
          await settings
            .getByRole("button", { name: labels.save, exact: true })
            .click();
          await expect(settings).toHaveCount(0);
          await page.goto(
            `${origins.get(context)!}/budgets/${budget}/${source}`,
          );
          await expect(
            page.locator(
              source === "planner" ? ".planner-grid" : ".history-grid",
            ),
          ).toContainText(exactName);
        }
        await hideAccount(page, language);
        await search(page, language, "Report");
        await expect(
          page.locator(
            source === "planner" ? ".planner-grid" : ".history-grid",
          ),
        ).not.toContainText("Hidden expense");
        await prepare(page, language, kind);
        const rows = await savedRows(page, language, kind, source),
          header = rows[0]!;
        expect(header).not.toContain(labels.gridAccount);
        const nameColumn = header.indexOf(
          source === "planner" ? labels.flowName : labels.gridFlow,
        );
        const amountColumn = header.indexOf(
          source === "planner" ? labels.scheduleAmount : labels.historyAmount,
        );
        expect(nameColumn).toBeGreaterThanOrEqual(0);
        expect(amountColumn).toBeGreaterThanOrEqual(0);
        const zero = rows.find(
          (row) => row[nameColumn] === (kind === "csv" ? "'" : "") + zeroName,
        );
        const exact = rows.find((row) => row[nameColumn] === exactName);
        expect(zero?.[amountColumn]).toBe(kind === "csv" ? "0.00" : "0");
        expect(exact?.[amountColumn]).toBe("90071992547409.91");
        const dueColumn = header.indexOf(labels.plannerDue);
        expect(dueColumn).toBeGreaterThanOrEqual(0);
        expect(exact?.[dueColumn]).toBe(
          kind === "csv"
            ? language === "en"
              ? "11/8/26"
              : "8/11/26"
            : language === "en"
              ? "November 8, 2026"
              : "8 de noviembre de 2026",
        );
        expect(rows.some((row) => row.includes("Hidden expense"))).toBe(false);
        if (source === "history") expect(rows).toHaveLength(3);
        if (source === "planner" && kind === "xlsx")
          expect(
            rows.some((row) =>
              row.some(
                (cell) =>
                  cell.includes(labels.categoryExpenseGroup + ": ") &&
                  cell.includes(language === "en" ? "12.50" : "12,50"),
              ),
            ),
          ).toBe(true);
        expect(
          state!.requests.every(
            (request) => !request.name.includes("recovery_key"),
          ),
        ).toBe(true);
      });
test("History report export includes every matching indexed page beyond rendered rows", async ({
  page,
  context,
}) => {
  await seed("history", "es", true);
  await connect(page, origins.get(context)!, "history", 1108);
  await search(page, "es", "Archived report");
  await expect(
    page.getByTestId("history-data-grid").getByRole("grid"),
  ).toHaveAttribute("aria-rowcount", "1105");
  expect(
    await page.getByTestId("history-data-grid").locator(".ag-row").count(),
  ).toBeLessThan(1104);
  await prepare(page, "es", "csv");
  const rows = await savedRows(page, "es", "csv", "history");
  expect(rows).toHaveLength(1105);
  const name = rows[0]!.indexOf(commonEs.gridFlow),
    amount = rows[0]!.indexOf(commonEs.historyAmount);
  const names = new Set(rows.slice(1).map((row) => row[name]));
  for (let index = 1000; index <= 2103; index++)
    expect(names.has("Archived report " + index)).toBe(true);
  expect(
    rows.find((row) => row[name] === "Archived report 2103")?.[amount],
  ).toBe("90071992547409.91");
});
test("changing a captured report revision clears its offered download and allows a fresh explicit capture", async ({
  page,
  context,
}) => {
  await seed("planner", "en");
  const realtime = await connect(page, origins.get(context)!, "planner");
  await prepare(page, "en", "csv");
  await state!.query(
    `UPDATE public.flows SET name='Report revised' WHERE id='${id(51)}';SELECT to_jsonb(true);`,
  );
  realtime.broadcast(`eb:v1:budget:${budget}`, "reconcile", {
    protocolVersion: 1,
    scope: { kind: "budget", id: budget },
    reason: "queue-overflow",
  });
  await expect(
    modal(page).getByRole("link", {
      name: commonEn.reportExportSave,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    modal(page).getByLabel(commonEn.reportExportPassphrase, { exact: true }),
  ).toHaveValue("");
  await stagingEmpty(page);
  await modal(page)
    .getByRole("button", { name: commonEn.close, exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
  await expect(page.locator(".planner-grid")).toContainText("Report revised");
  await prepare(page, "en", "csv");
  const rows = await savedRows(page, "en", "csv", "planner");
  expect(rows.some((row) => row.includes("Report revised"))).toBe(true);
});
for (const action of ["cancel", "close", "revoke"] as const)
  test(`prepared mobile report ${action} releases its download and staging`, async ({
    page,
    context,
  }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seed("history", "es");
    await connect(page, origins.get(context)!, "history");
    await prepare(page, "es", "xlsx");
    if (action === "cancel") {
      await page.screenshot({
        path: info.outputPath("report-ready-es-mobile.png"),
      });
      await modal(page)
        .getByRole("button", { name: commonEs.cancel, exact: true })
        .click();
      await expect(
        modal(page).getByLabel(commonEs.reportExportPassphrase, {
          exact: true,
        }),
      ).toHaveValue("");
      await expect(
        modal(page).getByRole("checkbox", {
          name: commonEs.recoveryIndependent,
          exact: true,
        }),
      ).not.toBeChecked();
      await stagingEmpty(page);
      await modal(page)
        .getByRole("button", { name: commonEs.close, exact: true })
        .click();
    } else if (action === "close") {
      await modal(page)
        .getByRole("button", { name: commonEs.close, exact: true })
        .click();
    } else {
      await state!.query(
        `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}';SELECT to_jsonb(true);`,
      );
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(page.locator(".history-grid")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: commonEs.backToBudgets, exact: true }),
      ).toBeVisible();
    }
    await expect(modal(page)).toHaveCount(0);
    await stagingEmpty(page);
    if (action !== "revoke") {
      await prepare(page, "es", "xlsx");
      const rows = await savedRows(page, "es", "xlsx", "history");
      expect(rows.some((row) => row.includes(exactName))).toBe(true);
    }
  });
