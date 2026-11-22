import { z } from "zod";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  advanceHistorySearchPage,
  assembleHistorySearchPages,
  historySearchPageSchema,
  historySearchPageRequestSchema,
  historySearchRequestSchema,
  type HistorySearchPageRequest,
  type HistorySearchPage,
} from "../../packages/core/src/history-search-pages.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, id, json } from "./mutation-fixture.js";
import {
  absentRevision,
  assertRefusal,
  historyCopies,
  historySearchCall,
  lastJson,
  searchRequest,
  searchEntities,
  searchRows,
} from "./history-search-fixture.js";

describe("indexed authorized History search", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    try {
      await database.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
      const { manifest, sources } = readMigrations(process.cwd());
      await database.sql(migrationTransaction(manifest, "hosted", sources));
      await database.sql(searchRows);
    } catch (error) {
      await database.dispose();
      throw error;
    }
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function read(target: unknown = searchRequest, extra = "", actor = 1) {
    return historySearchPageSchema.parse(
      lastJson(
        await database.sql(
          `BEGIN;${extra}${claims(actor)}SELECT ${historySearchCall(target)};ROLLBACK;`,
        ),
      ),
    );
  }
  async function refuses(
    target: unknown,
    message = "EB_INVALID_INPUT",
    code = "22023",
    actor: number | null = 1,
    extra = "",
  ) {
    await database.sql(`BEGIN;${extra}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
      ${assertRefusal(historySearchCall(target), message, code)}ROLLBACK;`);
  }
  it.each([1, 2, 4, 6])(
    "returns frozen rows and actual archived payment IDs to reader %s",
    async (actor) => {
      const result = await read(
        searchRequest,
        `UPDATE public.accounts SET name='Changed live account' WHERE id='${id(30)}';UPDATE public.categories SET name='Changed live category' WHERE id='${id(40)}';`,
        actor,
      );
      expect(result).toMatchObject({
        permission: actor === 6 ? "view" : actor === 2 ? "edit" : "owner",
        scopeRevision: 0,
        searchRevision: absentRevision,
        after: null,
        nextAfter: null,
        totalCount: 2,
        statuses: ["resolved", "deleted"],
        query: { kind: "text", text: "" },
      });
      expect(result.items.map((row) => row.id)).toEqual([id(91), id(90)]);
      expect(result.items[1]).toMatchObject({
        accountSnapshot: { name: "Synthetic original label" },
        categorySnapshot: { name: "Synthetic original category" },
        transactionIds: [id(81)],
      });
    },
  );
  it.each([
    [[], []],
    [["resolved"], [90]],
    [["deleted"], [91]],
    [
      ["deleted", "resolved"],
      [91, 90],
    ],
  ])("honors status selection %j", async (statuses, expected) => {
    const result = await read({ ...searchRequest, statuses });
    expect(result.items.map((row) => row.id)).toEqual(
      expected.map((n) => id(Number(n))),
    );
    expect(result.totalCount).toBe(expected.length);
  });
  it.each([
    ["original label", [90]],
    ["original category", [90]],
    ["older label", [91]],
    ["Changed live account", []],
    ["retain", [90]],
    ['"Synthetic retained history"', [90]],
    ["retained OR detached", [91, 90]],
    ["Synthetic -retained", [91]],
    ["\u00a0\u2000\uFEFF\t\n", [91, 90]],
    ["no such phrase 871231", []],
    ["'; DROP TABLE public.history; --", []],
  ])(
    "matches phrase, operators, literal terms and whitespace: %s",
    async (text, expected) => {
      const result = await read(
        { ...searchRequest, query: { kind: "text", text } },
        `UPDATE public.accounts SET name='Changed live account' WHERE id='${id(30)}';`,
      );
      expect(result.items.map((row) => row.id)).toEqual(expected.map(id));
      expect(result.query.text).toBe(text.trim());
    },
  );
  it.each(["%", "_", "\\"])("escapes literal wildcard %s", async (text) => {
    const extra = `UPDATE public.history SET description=${json("literal" + text + "marker")}#>>'{}' WHERE id='${id(90)}';`;
    const result = await read(
      { ...searchRequest, query: { kind: "text", text } },
      extra,
    );
    expect(result.items.map((row) => row.id)).toEqual([id(90)]);
  });
  it.each([
    [10, [90]],
    [-10, [90]],
    [20, [91]],
    [-20, [91]],
    [0, []],
    [9007199254740991, []],
    [-9007199254740991, []],
  ])(
    "matches integer money %s without treating negatives as negation",
    async (amount, expected) => {
      const result = await read({
        ...searchRequest,
        query: { kind: "money", text: `${amount}.00`, amount },
      });
      expect(result.items.map((row) => row.id)).toEqual(expected.map(id));
    },
  );
  it("preserves literal matching alongside an interpreted monetary term", async () => {
    const result = await read(
      {
        ...searchRequest,
        query: { kind: "money", text: "$999.00", amount: 99900 },
      },
      `UPDATE public.history SET description='Original $999.00 note' WHERE id='${id(91)}';`,
    );
    expect(result.items.map((row) => row.id)).toEqual([id(91)]);
  });
  it("reaches every chronological row through pinned pages and timestamp ties", async () => {
    const original = historySearchRequestSchema.parse(
      Object.fromEntries(
        Object.entries(searchRequest).filter(([key]) => key !== "after"),
      ),
    );
    const extra =
      historyCopies(1000, 1202) +
      `UPDATE public.history SET created_at='2026-10-03T00:00:00.000Z' WHERE id='${id(90)}';`;
    let request: HistorySearchPageRequest | null = { ...original, after: null };
    let progress = { received: 0, totalCount: null as number | null };
    const pages: HistorySearchPage[] = [];
    while (request !== null) {
      const page = await read(request, extra, 6);
      pages.push(page);
      const advanced = advanceHistorySearchPage(request, page, progress);
      request = advanced.next;
      progress = advanced.progress;
    }
    expect(pages.map((page) => page.items.length)).toEqual([100, 100, 5]);
    const result = assembleHistorySearchPages(original, pages);
    expect(result.items.map((row) => row.id)).toEqual([
      id(90),
      ...Array.from({ length: 203 }, (_, index) => id(1202 - index)),
      id(91),
    ]);
  });
  it.each([
    null,
    {},
    { ...searchRequest, extra: true },
    { ...searchRequest, budgetId: null },
    { ...searchRequest, query: null },
    { ...searchRequest, query: { kind: "unknown", text: "" } },
    { ...searchRequest, query: { kind: "text", text: "x", amount: 10 } },
    { ...searchRequest, query: { kind: "text", text: "x".repeat(4097) } },
    { ...searchRequest, query: { kind: "text", text: 1 } },
    { ...searchRequest, query: { kind: "money", text: "", amount: 10 } },
    { ...searchRequest, query: { kind: "money", text: "10", amount: 1.5 } },
    {
      ...searchRequest,
      query: { kind: "money", text: "10", amount: 9007199254740992 },
    },
    { ...searchRequest, statuses: null },
    { ...searchRequest, statuses: ["resolved", "resolved"] },
    { ...searchRequest, statuses: ["pending"] },
    { ...searchRequest, statuses: [null] },
    { ...searchRequest, expectedScopeRevision: -1 },
    { ...searchRequest, expectedScopeRevision: "0" },
    {
      ...searchRequest,
      expectedSearchRevision: { ...absentRevision, completed: false },
    },
    {
      ...searchRequest,
      expectedSearchRevision: { ...absentRevision, afterId: id(90) },
    },
    {
      ...searchRequest,
      expectedSearchRevision: { ...absentRevision, generation: 1.5 },
    },
    {
      ...searchRequest,
      expectedSearchRevision: { ...absentRevision, actor: id(1) },
    },
    {
      ...searchRequest,
      after: { id: id(91), createdAt: "2026-10-02T12:00:00.000Z" },
    },
    ...[
      "2026-02-30T12:00:00.000Z",
      "2026-10-02T12:00:00Z",
      "2026-10-02T12:00:00.000+00:00",
      "0000-01-01T00:00:00.000Z",
    ].map((createdAt) => ({
      ...searchRequest,
      expectedScopeRevision: 0,
      expectedSearchRevision: absentRevision,
      after: { id: id(91), createdAt },
    })),
  ])("rejects malformed public input %#", async (target) => {
    await refuses(target);
  });
  it.each([3, 5])("does not grant budget data to actor %s", async (actor) => {
    await refuses(
      searchRequest,
      actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED",
      "42501",
      actor,
    );
  });
  it("requires a current authenticated session", async () => {
    await refuses(searchRequest, "EB_UNAUTHENTICATED", "42501", null);
  });
  it("refuses revoked budget permission", async () => {
    await refuses(
      searchRequest,
      "EB_DENIED",
      "42501",
      6,
      `DELETE FROM public.budget_access WHERE user_id='${id(6)}';`,
    );
  });
  it("refuses a missing budget without returning counts", async () => {
    await refuses(
      { ...searchRequest, budgetId: id(999) },
      "EB_DENIED",
      "42501",
      6,
    );
  });
  it.each([
    { expectedScopeRevision: 1 },
    {
      expectedSearchRevision: {
        generation: 1,
        afterId: null,
        completed: false,
      },
    },
  ])("refuses changed financial or reindex state %j", async (patch) => {
    await refuses(
      { ...searchRequest, ...patch },
      "EB_VERSION_CONFLICT",
      "P0001",
    );
  });
  it.each([
    { after: { id: id(999), createdAt: "2026-10-02T12:00:00.000Z" } },
    { after: { id: id(91), createdAt: "2026-10-02T12:00:00.001Z" } },
    {
      after: { id: id(91), createdAt: "2026-10-02T12:00:00.000Z" },
      statuses: ["resolved"],
    },
    {
      after: { id: id(91), createdAt: "2026-10-02T12:00:00.000Z" },
      query: { kind: "text", text: "retained" },
    },
  ])("refuses cursors outside the exact filtered result %j", async (patch) => {
    await refuses(
      {
        ...searchRequest,
        expectedScopeRevision: 0,
        expectedSearchRevision: absentRevision,
        ...patch,
      },
      "EB_DENIED",
      "42501",
    );
  });
  it.each([
    {
      date: "2026-10-02",
      timeZone: "UTC",
      inside: ["2026-10-02T00:00:00.000Z", "2026-10-02T23:59:59.999Z"],
      outside: ["2026-10-01T23:59:59.999Z", "2026-10-03T00:00:00.000Z"],
    },
    {
      date: "2026-03-08",
      timeZone: "America/New_York",
      inside: ["2026-03-08T05:00:00.000Z", "2026-03-09T03:59:59.999Z"],
      outside: ["2026-03-08T04:59:59.999Z", "2026-03-09T04:00:00.000Z"],
    },
    {
      date: "2026-11-01",
      timeZone: "America/New_York",
      inside: ["2026-11-01T04:00:00.000Z", "2026-11-02T04:59:59.999Z"],
      outside: ["2026-11-01T03:59:59.999Z", "2026-11-02T05:00:00.000Z"],
    },
    {
      date: "2026-11-01",
      timeZone: "America/Havana",
      inside: [
        "2026-11-01T04:00:00.000Z",
        "2026-11-01T05:00:00.000Z",
        "2026-11-02T04:59:59.999Z",
      ],
      outside: ["2026-11-01T03:59:59.999Z", "2026-11-02T05:00:00.000Z"],
    },
    {
      date: "2011-12-30",
      timeZone: "Pacific/Apia",
      inside: [],
      outside: ["2011-12-30T09:59:59.999Z", "2011-12-30T10:00:00.000Z"],
    },
    ...["+01", "+0100", "+01:00"].map((timeZone) => ({
      date: "2026-10-02",
      timeZone,
      inside: ["2026-10-01T23:00:00.000Z", "2026-10-02T22:59:59.999Z"],
      outside: ["2026-10-01T22:59:59.999Z", "2026-10-02T23:00:00.000Z"],
    })),
    {
      date: "2026-10-02",
      timeZone: "-0430",
      inside: ["2026-10-02T04:30:00.000Z", "2026-10-03T04:29:59.999Z"],
      outside: ["2026-10-02T04:29:59.999Z", "2026-10-03T04:30:00.000Z"],
    },
    {
      date: "2026-10-02",
      timeZone: "+23:59",
      inside: ["2026-10-01T00:01:00.000Z", "2026-10-02T00:00:59.999Z"],
      outside: ["2026-10-01T00:00:59.999Z", "2026-10-02T00:01:00.000Z"],
    },
    {
      date: "0001-01-01",
      timeZone: "utc",
      inside: ["0001-01-01T00:00:00.000Z", "0001-01-01T23:59:59.999Z"],
      outside: ["0001-01-02T00:00:00.000Z"],
    },
    {
      date: "9999-12-31",
      timeZone: "UTC",
      inside: ["9999-12-31T00:00:00.000Z", "9999-12-31T23:59:59.999Z"],
      outside: ["9999-12-30T23:59:59.999Z"],
    },
  ])(
    "matches the actual local action day for $date in $timeZone",
    async ({ date, timeZone, inside, outside }) => {
      const stamps = [...inside, ...outside];
      const extra =
        historyCopies(1000, 1000 + stamps.length - 1) +
        `UPDATE public.history SET created_at='2000-01-01T00:00:00.000Z';` +
        stamps
          .map(
            (stamp, index) =>
              `UPDATE public.history SET created_at='${stamp}' WHERE id='${id(1000 + index)}';`,
          )
          .join("\n");
      const result = await read(
        {
          ...searchRequest,
          query: { kind: "date", text: "selected day", date, timeZone },
        },
        extra,
      );
      expect(result.items.map((row) => row.id)).toEqual(
        inside.map((_, index) => id(1000 + index)).reverse(),
      );
      expect(result.totalCount).toBe(inside.length);
    },
  );
  it.each(["due_date", "pay_on_date", "paid_date"])(
    "matches retained %s on a skipped local calendar day",
    async (field) => {
      const result = await read(
        {
          ...searchRequest,
          query: {
            kind: "date",
            text: "selected day",
            date: "2011-12-30",
            timeZone: "Pacific/Apia",
          },
        },
        `UPDATE public.history SET ${field}='2011-12-30' WHERE id='${id(90)}';`,
      );
      expect(result.items.map((row) => row.id)).toEqual([id(90)]);
    },
  );
  it.each([
    { date: "2026-02-30", timeZone: "UTC" },
    { date: "0000-01-01", timeZone: "UTC" },
    { date: "10000-01-01", timeZone: "UTC" },
    { date: "2026-10-01", timeZone: "Missing/Zone" },
    { date: "2026-10-01", timeZone: "+24:00" },
    { date: "2026-10-01", timeZone: "+01:60" },
    { date: "2026-10-01", timeZone: "+01:00:00" },
    { date: "2026-10-01", timeZone: "" },
    { date: "2026-10-01", timeZone: null },
    { date: "2026-10-01", timeZone: "x".repeat(129) },
  ])("rejects malformed date interpretation %j", async (patch) => {
    await refuses({
      ...searchRequest,
      query: { kind: "date", text: "selected day", ...patch },
    });
  });
  it("pins actual reindex progress, completion and supersession without changing financial rows", async () => {
    const request = {
      ...searchRequest,
      query: { kind: "text", text: "comer" },
    };
    const enqueue = (requestId: number, language: string) =>
      `SELECT set_config('synthetic.receipt',eb_private.fn_search_reindex_request(${json({ requestId: id(requestId), scope: { kind: "budget", budgetId: searchRequest.budgetId }, resource: "history", language })})::text,true);`;
    const job = "(current_setting('synthetic.receipt')::jsonb->>'jobId')::uuid";
    const batch = `eb_private.fn_search_reindex_batch(${job},'${id(700)}',1,1)`;
    const capture = (name: string) =>
      `SELECT set_config('synthetic.${name}',${historySearchCall(request)}::text,true);`;
    const pinnedCall = (name: string) =>
      `public.fn_history_search_read(${json(request)}||jsonb_build_object('expectedScopeRevision',0,'expectedSearchRevision',current_setting('synthetic.${name}')::jsonb->'searchRevision'))`;
    const output = lastJson(
      await database.sql(`BEGIN;
      UPDATE public.history SET name='Comiendo tranquilamente';
      CREATE TEMP TABLE original_history AS SELECT to_jsonb(h)-ARRAY['search_language','search_text','search_vector'] AS row FROM public.history h;
      ${claims()} RESET ROLE;${capture("absent")}${enqueue(800, "es-MX")}${capture("queued")}
      ${assertRefusal(pinnedCall("absent"), "EB_VERSION_CONFLICT", "P0001")}
      UPDATE public.jobs SET state='running',attempts=1,fence=1,lease_token='${id(700)}',heartbeat_at=clock_timestamp(),lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=${job};
      SELECT ${batch};${capture("partial")}
      ${assertRefusal(pinnedCall("queued"), "EB_VERSION_CONFLICT", "P0001")}
      SELECT ${batch};${capture("full")}
      ${assertRefusal(pinnedCall("partial"), "EB_VERSION_CONFLICT", "P0001")}
      SELECT ${batch};${capture("complete")}
      ${assertRefusal(pinnedCall("full"), "EB_VERSION_CONFLICT", "P0001")}
      ${enqueue(801, "en")}${capture("superseded")}
      ${assertRefusal(pinnedCall("complete"), "EB_VERSION_CONFLICT", "P0001")}
      SELECT jsonb_build_object('pages',jsonb_build_array(${["absent", "queued", "partial", "full", "complete", "superseded"].map((name) => `current_setting('synthetic.${name}')::jsonb`).join(",")}),
        'unchanged',NOT EXISTS((SELECT row FROM original_history) EXCEPT (SELECT to_jsonb(h)-ARRAY['search_language','search_text','search_vector'] FROM public.history h)));
      ROLLBACK;`),
    );
    const parsed = z
      .strictObject({
        pages: z.array(historySearchPageSchema),
        unchanged: z.boolean(),
      })
      .parse(output);
    expect(parsed.unchanged).toBe(true);
    expect(parsed.pages.map((page) => page.totalCount)).toEqual([
      0, 0, 1, 2, 2, 2,
    ]);
    expect(parsed.pages.map((page) => page.scopeRevision)).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
    expect(parsed.pages.map((page) => page.searchRevision)).toEqual([
      absentRevision,
      { generation: 1, afterId: null, completed: false },
      { generation: 1, afterId: id(90), completed: false },
      { generation: 1, afterId: id(91), completed: false },
      { generation: 1, afterId: id(91), completed: true },
      { generation: 2, afterId: null, completed: false },
    ]);
    expect(parsed.pages[2]!.items.map((row) => row.id)).toEqual([id(90)]);
  });
  it("uses the stored simple dictionary after an unsupported-language reindex", async () => {
    const result = lastJson(
      await database.sql(`BEGIN;
      UPDATE public.history SET name=CASE WHEN id='${id(90)}' THEN '電車 速い' ELSE 'バス 遅い' END;
      ${claims()} RESET ROLE;
      SELECT set_config('synthetic.receipt',eb_private.fn_search_reindex_request(${json({ requestId: id(800), scope: { kind: "budget", budgetId: searchRequest.budgetId }, resource: "history", language: "ja" })})::text,true);
      UPDATE public.jobs SET state='running',attempts=1,fence=1,lease_token='${id(700)}',heartbeat_at=clock_timestamp(),lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id=(current_setting('synthetic.receipt')::jsonb->>'jobId')::uuid;
      SELECT eb_private.fn_search_reindex_batch((current_setting('synthetic.receipt')::jsonb->>'jobId')::uuid,'${id(700)}',1,200);
      SELECT jsonb_build_object('simple',(SELECT bool_and(search_language='simple') FROM public.history),'page',${historySearchCall({ ...searchRequest, query: { kind: "text", text: "電車 OR bicycle" } })});ROLLBACK;`),
    );
    const parsed = z
      .strictObject({ simple: z.boolean(), page: historySearchPageSchema })
      .parse(result);
    expect(parsed.simple).toBe(true);
    expect(parsed.page.items.map((row) => row.id)).toEqual([id(90)]);
    expect(parsed.page.searchRevision).toEqual({
      generation: 1,
      afterId: id(91),
      completed: true,
    });
  });
  it("refuses a previously returned page after an independent financial revision", async () => {
    const page = await read(searchRequest, historyCopies(1000, 1100));
    await refuses(
      {
        ...searchRequest,
        expectedScopeRevision: page.scopeRevision,
        expectedSearchRevision: page.searchRevision,
        after: page.nextAfter,
      },
      "EB_VERSION_CONFLICT",
      "P0001",
      6,
      historyCopies(1000, 1100) +
        `UPDATE public.scope_revisions SET revision=revision+1 WHERE kind='budget' AND id='${searchRequest.budgetId}';`,
    );
  });
  it("enforces byte bounds without imposing a total history quota", async () => {
    const extra = `UPDATE public.history SET description=repeat('synthetic ',70000);`;
    const first = await read(searchRequest, extra);
    expect(first.items).toHaveLength(1);
    expect(first.totalCount).toBe(2);
    expect(first.nextAfter?.id).toBe(id(91));
    const second = await read(
      {
        ...searchRequest,
        expectedScopeRevision: first.scopeRevision,
        expectedSearchRevision: first.searchRevision,
        after: first.nextAfter,
      },
      extra,
    );
    expect(second.items.map((row) => row.id)).toEqual([id(90)]);
    expect(second.nextAfter).toBeNull();
  });
  it("rejects an individual archived row above the transport byte ceiling", async () => {
    await refuses(
      searchRequest,
      "EB_OCCURRENCE_READ_CAPACITY",
      "54000",
      6,
      `UPDATE public.history SET description=repeat('synthetic ',840000) WHERE id='${id(90)}';`,
    );
  });
  it("counts the echoed Unicode query in the normal page byte limit", async () => {
    const request = {
      ...searchRequest,
      query: { kind: "money", text: "🧾".repeat(4096), amount: 20 },
    };
    const result = lastJson(
      await database.sql(`BEGIN;${historyCopies(1000, 1000)}
      UPDATE public.history SET description=repeat('x ',260000);
      ${claims(6)}SELECT jsonb_build_object('bytes',octet_length(result::text),'loaded',jsonb_array_length(result->'items'),'total',result->'totalCount','next',result->'nextAfter') FROM (SELECT ${historySearchCall(request)} AS result) r;ROLLBACK;`),
    );
    const parsed = z
      .object({
        bytes: z.number(),
        loaded: z.number(),
        total: z.number(),
        next: z.object({ id: z.string() }).nullable(),
      })
      .parse(result);
    expect(parsed.bytes).toBeLessThanOrEqual(1048576);
    expect(parsed.loaded).toBe(1);
    expect(parsed.total).toBe(2);
    expect(parsed.next?.id).toBe(id(1000));
  });
  it("counts the echoed Unicode query in the single-row transport ceiling", async () => {
    await refuses(
      {
        ...searchRequest,
        query: { kind: "money", text: "🧾".repeat(4096), amount: -10 },
      },
      "EB_OCCURRENCE_READ_CAPACITY",
      "54000",
      6,
      `UPDATE public.history SET description=repeat('x ',4190000) WHERE id='${id(90)}';`,
    );
  });
  it("assembles committed SQL history through the shared adapter", async () => {
    await database.sql(historyCopies(1000, 1202));
    try {
      const scope = createAdapterScope();
      const connection = scope.select({
        connectionId: id(900),
        mode: "hosted",
      });
      const requests: HistorySearchPageRequest[] = [];
      const adapter = createDataAdapter({
        connection,
        scope,
        transport: {
          async execute(call) {
            call.dispatched();
            if (call.operation === "bootstrap")
              return lastJson(
                await database.sql(
                  `BEGIN;${claims(6)}SELECT public.fn_session_bootstrap();ROLLBACK;`,
                ),
              );
            expect(call.operation).toBe("history-search.read");
            requests.push(historySearchPageRequestSchema.parse(call.request));
            return lastJson(
              await database.sql(
                `BEGIN;${claims(6)}SELECT ${historySearchCall(call.request)};ROLLBACK;`,
              ),
            );
          },
        },
      });
      const session = scope.bind(
        connection,
        await adapter.bootstrap(connection),
      );
      const request = {
        budgetId: searchRequest.budgetId,
        query: searchRequest.query,
        statuses: searchRequest.statuses,
        expectedScopeRevision: null,
        expectedSearchRevision: null,
      };
      const result = await adapter.readHistorySearch(session, request);
      expect(result.items.map((row) => row.id)).toEqual([
        ...Array.from({ length: 203 }, (_, index) => id(1202 - index)),
        id(91),
        id(90),
      ]);
      expect(result).toMatchObject({
        totalCount: 205,
        permission: "view",
        scopeRevision: 0,
        searchRevision: absentRevision,
      });
      expect(requests).toHaveLength(3);
      expect(requests[0]!.expectedSearchRevision).toBeNull();
      expect(
        requests
          .slice(1)
          .every(
            (item) =>
              item.expectedScopeRevision === 0 &&
              item.expectedSearchRevision?.generation === 0,
          ),
      ).toBe(true);
    } finally {
      await database.sql(
        `DELETE FROM public.history WHERE id BETWEEN '${id(1000)}' AND '${id(1202)}';`,
      );
    }
  });
  it.each([0, 9007199254740991, -9007199254740991])(
    "preserves exact stored safe-integer money %s",
    async (amount) => {
      const result = await read(
        {
          ...searchRequest,
          query: { kind: "money", text: "selected amount", amount },
        },
        `UPDATE public.history SET amount=${amount} WHERE id='${id(90)}';`,
      );
      expect(result.items.map((row) => row.id)).toEqual([id(90)]);
      expect(result.items[0]!.amount).toBe(amount);
    },
  );
  it("matches both directions for positive money and only the negative direction for negative money", async () => {
    const extra = `UPDATE public.history SET amount=10 WHERE id='${id(91)}';`;
    const positive = await read(
      {
        ...searchRequest,
        query: { kind: "money", text: "selected amount", amount: 10 },
      },
      extra,
    );
    const negative = await read(
      {
        ...searchRequest,
        query: { kind: "money", text: "selected amount", amount: -10 },
      },
      extra,
    );
    expect(positive.items.map((row) => row.id)).toEqual([id(91), id(90)]);
    expect(negative.items.map((row) => row.id)).toEqual([id(90)]);
  });
  it("never includes foreign history in counts, results or cursor authority", async () => {
    const extra = `INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic foreign','JPY');
      INSERT INTO public.history(id,budget_id,flow_id,schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot,created_at)
      SELECT '${id(92)}','${id(21)}',NULL,'${id(99)}',position,status,due_date,pay_on_date,'Synthetic foreign unique',amount,account_snapshot,category_snapshot,jsonb_set(schedule_snapshot,'{id}',to_jsonb('${id(99)}'::text)),created_at FROM public.history WHERE id='${id(91)}';`;
    const all = await read(searchRequest, extra, 6);
    const matching = await read(
      { ...searchRequest, query: { kind: "text", text: "foreign unique" } },
      extra,
      6,
    );
    expect(all.totalCount).toBe(2);
    expect(matching.totalCount).toBe(0);
    await refuses(
      {
        ...searchRequest,
        expectedScopeRevision: 0,
        expectedSearchRevision: absentRevision,
        after: { id: id(92), createdAt: "2026-10-02T12:00:00.000Z" },
      },
      "EB_DENIED",
      "42501",
      6,
      extra,
    );
  });
  it("uses the initialized local identity and preserves the financial-entry recovery gate", async () => {
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      await local.sql(
        `SET ROLE eb_local_app;${assertRefusal(historySearchCall(), "EB_UNAUTHENTICATED", "42501")}`,
      );
      const owner = await local.sql(
        "\\set QUIET on\nSET ROLE eb_local_app;SELECT public.fn_initialize_local_identity();",
      );
      await local.sql(`INSERT INTO public.budgets(id,name,currency) VALUES ('${searchRequest.budgetId}','Synthetic local history','JPY');
        INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${searchRequest.budgetId}','${owner}','owner');
        INSERT INTO public.scope_revisions(kind,id) VALUES ('budget','${searchRequest.budgetId}');${searchEntities}`);
      const result = historySearchPageSchema.parse(
        lastJson(
          await local.sql(
            `BEGIN;SET LOCAL ROLE eb_local_app;SELECT ${historySearchCall()};ROLLBACK;`,
          ),
        ),
      );
      expect(result).toMatchObject({
        permission: "owner",
        totalCount: 2,
        searchRevision: absentRevision,
      });
      await local.sql(
        `SET ROLE eb_local_app;${assertRefusal(`public.fn_budget_mutate(${json({ requestId: id(990), command: "budget.create", input: { name: "Synthetic blocked entry", currency: "JPY" } })})`, "EB_RECOVERY_REQUIRED", "55000")}`,
      );
    } finally {
      await local.dispose();
    }
  });
  it("restricts execution and hardens the definer search path", async () => {
    const result: unknown = JSON.parse(
      await database.sql(`SELECT jsonb_build_object(
      'authenticated',has_function_privilege('authenticated','public.fn_history_search_read(jsonb)','EXECUTE'),
      'anon',has_function_privilege('anon','public.fn_history_search_read(jsonb)','EXECUTE'),
      'service',has_function_privilege('service_role','public.fn_history_search_read(jsonb)','EXECUTE'),
      'private',has_function_privilege('authenticated','eb_private.fn_history_search_input(jsonb)','EXECUTE'),
      'definer',prosecdef,'volatility',provolatile,'settings',proconfig) FROM pg_proc WHERE oid='public.fn_history_search_read(jsonb)'::regprocedure;`),
    );
    expect(result).toEqual({
      authenticated: true,
      anon: false,
      service: false,
      private: false,
      definer: true,
      volatility: "s",
      settings: ["search_path=pg_catalog"],
    });
  });
});
