import { readFileSync } from "node:fs";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  advanceNotificationInboxPage,
  matchesNotificationInboxPage,
  notificationInboxPageSchema,
} from "../../packages/core/src/notification-inbox.js";
import { notificationNoticeFixtures } from "../../packages/core/tests/notification-notice-fixture.js";
import { notificationDigestFixture } from "../../packages/core/tests/notification-digest-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { createNotificationInboxSession } from "../../packages/platform/src/notification-inbox-session.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";

const stamp = "2026-11-15T00:00:00.000Z";
const request = { after: null, expectedScopeRevision: null };
const cursor = (n: number) => ({ id: id(n), createdAt: stamp });
const seed = `
  INSERT INTO public.notifications(id,recipient_id,kind,parameters,budget_id,created_at,updated_at,read_at) VALUES
    ('${id(501)}','${id(2)}','system','{"version":1,"title":"Synthetic current notice"}','${budget}','${stamp}','${stamp}',NULL),
    ('${id(502)}','${id(2)}','system','{"version":1,"message":"Synthetic earlier notice"}',NULL,'${stamp}','${stamp}','${stamp}'),
    ('${id(503)}','${id(2)}','system','{"version":1}',NULL,'2026-11-14T00:00:00.000Z','2026-11-14T00:00:00.000Z',NULL),
    ('${id(599)}','${id(6)}','system','{"version":1,"title":"Other recipient"}',NULL,'${stamp}','${stamp}',NULL);
  UPDATE public.notifications SET historical_budget_id='${budget}',historical_invitation_id='${id(888)}' WHERE id='${id(503)}';
  UPDATE public.scope_revisions SET revision=17 WHERE kind='personal' AND id='${id(2)}';`;
const captured = z.strictObject({
  data: z.unknown().optional(),
  error: z.strictObject({ code: z.string(), message: z.string() }).optional(),
});
const pagedSeed = `DELETE FROM public.notifications WHERE recipient_id='${id(2)}';
  INSERT INTO public.notifications(id,recipient_id,kind,parameters,created_at,updated_at)
  SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${id(2)}','system','{"version":1}','${stamp}','${stamp}' FROM generate_series(1000,1219) n;`;

describe("authenticated notification history reader", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function call(
    input: unknown = request,
    setup = "",
    identity = claims(2),
  ) {
    const output =
      await database.sql(`BEGIN;${fixture}${seed}${setup}${identity}
      DO $capture$ DECLARE result jsonb;BEGIN
        BEGIN result:=jsonb_build_object('data',public.fn_notifications_read(${json(input)}));
        EXCEPTION WHEN OTHERS THEN result:=jsonb_build_object('error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM));END;
        PERFORM set_config('synthetic.result',result::text,true);END $capture$;
      SELECT current_setting('synthetic.result');ROLLBACK;`);
    return captured.parse(JSON.parse(output.split("\n").at(-2) ?? ""));
  }
  async function historyOwner(setup: () => string = () => "") {
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id(901), mode: "hosted" });
    const lifetime = new AbortController();
    const reads: unknown[] = [];
    const data = createDataAdapter({
      connection,
      scope,
      transport: {
        async execute(input) {
          input.signal.throwIfAborted();
          expect(["bootstrap", "notifications.read"]).toContain(
            input.operation,
          );
          input.dispatched();
          if (input.operation === "bootstrap") {
            const output = await database.sql(
              `BEGIN;${fixture}${seed}${claims(2)}SELECT jsonb_build_object('data',public.fn_session_bootstrap());ROLLBACK;`,
            );
            return captured.parse(JSON.parse(output.split("\n").at(-2) ?? ""))
              .data;
          }
          reads.push(input.request);
          const output = await call(input.request, pagedSeed + setup());
          if (output.error)
            throw databaseFailure(output.error, {
              authority: "user",
              operation: "read",
            });
          return output.data;
        },
      },
    });
    try {
      const context = scope.bind(connection, await data.bootstrap(connection));
      const owner = createNotificationInboxSession({
        context,
        lifetime: lifetime.signal,
        data,
      });
      return {
        owner,
        reads,
        dispose() {
          lifetime.abort();
          owner.dispose();
          scope.clear();
        },
      };
    } catch (error) {
      lifetime.abort();
      scope.clear();
      throw error;
    }
  }
  it("assembles 220 actual SQL notices in explicit immutable owner pages", async () => {
    const f = await historyOwner();
    try {
      const first = await f.owner.refresh();
      expect(first).toMatchObject({
        actorId: id(2),
        totalCount: 220,
        unreadCount: 220,
        scopeRevision: 17,
        nextAfter: cursor(1099),
      });
      expect(first.items).toHaveLength(100);
      const second = await f.owner.loadMore();
      expect(second.items).toHaveLength(200);
      expect(second.nextAfter).toEqual(cursor(1199));
      const complete = await f.owner.loadMore();
      expect(complete.items.map((row) => row.id)).toEqual(
        Array.from({ length: 220 }, (_, n) => id(1000 + n)),
      );
      expect(complete.nextAfter).toBeNull();
      expect(Object.isFrozen(complete.items[0]!.content.parameters)).toBe(true);
      expect(await f.owner.loadMore()).toBe(complete);
      expect(f.reads).toHaveLength(3);
      f.owner.close();
      expect(f.owner.getSnapshot()).toEqual({
        status: "idle",
        inbox: null,
        error: null,
      });
      expect((await f.owner.refresh()).items).toHaveLength(100);
    } finally {
      f.dispose();
    }
  });
  it("withdraws actual SQL pages on revision conflict and restarts above the monotonic floor", async () => {
    let revision = 17;
    const f = await historyOwner(
      () =>
        `UPDATE public.scope_revisions SET revision=${revision} WHERE kind='personal' AND id='${id(2)}';`,
    );
    try {
      await f.owner.refresh();
      revision = 18;
      await expect(f.owner.loadMore()).rejects.toMatchObject({
        code: "version_conflict",
      });
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "error",
        inbox: null,
        error: { code: "version_conflict" },
      });
      expect((await f.owner.refresh(18)).scopeRevision).toBe(18);
      await expect(f.owner.refresh(19)).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot().inbox).toBeNull();
      revision = 19;
      const current = await f.owner.refresh();
      expect(current.scopeRevision).toBe(19);
      expect(current.items).toHaveLength(100);
      expect(f.reads[1]).toEqual({
        after: cursor(1099),
        expectedScopeRevision: 17,
      });
      expect(f.reads.slice(2)).toEqual(Array(3).fill(request));
    } finally {
      f.dispose();
    }
  });
  it.each([
    [
      "membership removal",
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
      "membership_required",
    ],
    [
      "session loss",
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
      "unauthenticated",
    ],
    [
      "identity retirement",
      `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(2)}';`,
      "unauthenticated",
    ],
  ] as const)(
    "withdraws the actual SQL owner history after %s",
    async (_name, change, code) => {
      let changed = false;
      const f = await historyOwner(() => (changed ? change : ""));
      try {
        expect((await f.owner.refresh()).items).toHaveLength(100);
        changed = true;
        await expect(f.owner.loadMore()).rejects.toMatchObject({ code });
        expect(f.owner.getSnapshot()).toMatchObject({
          status: "denied",
          inbox: null,
          error: { code },
        });
        expect(f.reads).toHaveLength(2);
      } finally {
        f.dispose();
      }
    },
  );
  it.each([
    [
      "budget access removal",
      `DELETE FROM public.budget_access WHERE user_id='${id(2)}';`,
      null,
      request,
      claims(2),
    ],
    [
      "empty personal history",
      `DELETE FROM public.notifications WHERE recipient_id='${id(2)}';`,
      null,
      request,
      claims(2),
    ],
    [
      "owned continuation",
      "",
      null,
      { after: cursor(501), expectedScopeRevision: 17 },
      claims(2),
    ],
    [
      "instance membership removal",
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
      "membership_required",
      request,
      claims(2),
    ],
    [
      "session loss",
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
      "unauthenticated",
      request,
      claims(2),
    ],
    [
      "identity retirement",
      `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(2)}';`,
      "unauthenticated",
      request,
      claims(2),
    ],
    [
      "personal revision drift",
      `UPDATE public.scope_revisions SET revision=18 WHERE kind='personal' AND id='${id(2)}';`,
      "version_conflict",
      { after: cursor(501), expectedScopeRevision: 17 },
      claims(2),
    ],
    [
      "another recipient's cursor",
      "",
      "denied",
      { after: cursor(599), expectedScopeRevision: 17 },
      claims(2),
    ],
    ["transport identity replacement", "", "retry_later", request, claims(6)],
  ] as const)(
    "preserves actual SQL adapter boundaries after %s",
    async (name, setup, code, nextRequest, identity) => {
      const scope = createAdapterScope();
      const connection = scope.select({
        connectionId: id(901),
        mode: "hosted",
      });
      const calls: string[] = [];
      let changed = false;
      const data = createDataAdapter({
        connection,
        scope,
        transport: {
          async execute(input) {
            input.signal.throwIfAborted();
            expect(["bootstrap", "notifications.read"]).toContain(
              input.operation,
            );
            input.dispatched();
            calls.push(input.operation);
            const output =
              input.operation === "bootstrap"
                ? captured.parse(
                    JSON.parse(
                      (
                        await database.sql(
                          `BEGIN;${fixture}${seed}${claims(2)}SELECT jsonb_build_object('data',public.fn_session_bootstrap());ROLLBACK;`,
                        )
                      )
                        .split("\n")
                        .at(-2) ?? "",
                    ),
                  )
                : await call(
                    input.request,
                    changed ? setup : "",
                    changed ? identity : claims(2),
                  );
            if (output.error)
              throw databaseFailure(output.error, {
                authority: "user",
                operation: "read",
              });
            return output.data;
          },
        },
      });
      try {
        const context = scope.bind(
          connection,
          await data.bootstrap(connection),
        );
        await expect(
          data.readNotificationInbox(context, request),
        ).resolves.toMatchObject({
          actorId: id(2),
          scopeRevision: 17,
          totalCount: 3,
          unreadCount: 2,
        });
        changed = true;
        if (code === null) {
          const result = await data.readNotificationInbox(context, nextRequest);
          expect(result.actorId).toBe(id(2));
          const expectedIds =
            name === "empty personal history"
              ? []
              : name === "owned continuation"
                ? [id(502), id(503)]
                : [id(501), id(502), id(503)];
          expect(result.items.map((row) => row.id)).toEqual(expectedIds);
          expect(result.totalCount).toBe(
            name === "empty personal history" ? 0 : 3,
          );
        } else {
          await expect(
            data.readNotificationInbox(context, nextRequest),
          ).rejects.toMatchObject({ code });
        }
        expect(calls).toEqual([
          "bootstrap",
          "notifications.read",
          "notifications.read",
        ]);
      } finally {
        scope.clear();
      }
    },
  );
  it("returns only the current recipient, exact counts, current and inert references", async () => {
    const result = await call();
    expect(result.error).toBeUndefined();
    const page = notificationInboxPageSchema.parse(result.data);
    expect(matchesNotificationInboxPage(request, page, id(2))).toBe(true);
    expect(page).toMatchObject({
      actorId: id(2),
      scopeRevision: 17,
      totalCount: 3,
      unreadCount: 2,
      after: null,
      nextAfter: null,
    });
    expect(page.items.map((row) => row.id)).toEqual([
      id(501),
      id(502),
      id(503),
    ]);
    expect(page.items[2]).toMatchObject({
      budgetId: null,
      historicalBudgetId: budget,
      invitationId: null,
      historicalInvitationId: id(888),
    });
    expect(JSON.stringify(page)).not.toContain("Other recipient");
  });
  it("retains personal facts after budget access removal without conferring navigation authority", async () => {
    const result = await call(
      request,
      `DELETE FROM public.budget_access WHERE user_id='${id(2)}';`,
    );
    expect(notificationInboxPageSchema.parse(result.data).items).toHaveLength(
      3,
    );
  });
  it("returns an empty personal inbox and explicit zero revision without another recipient's counts", async () => {
    const result = await call(
      request,
      `DELETE FROM public.notifications WHERE recipient_id='${id(2)}';DELETE FROM public.scope_revisions WHERE kind='personal' AND id='${id(2)}';`,
    );
    expect(notificationInboxPageSchema.parse(result.data)).toMatchObject({
      actorId: id(2),
      scopeRevision: 0,
      totalCount: 0,
      unreadCount: 0,
      items: [],
      nextAfter: null,
    });
  });
  it("validates all retained notice content, multi-currency digests and private response history", async () => {
    const contents = [
      ...notificationNoticeFixtures(),
      { kind: "bill-due-digest", parameters: notificationDigestFixture() },
      { kind: "system", parameters: { version: 1, title: "Synthetic system" } },
    ];
    const inserts = contents
      .map(
        (content, n) =>
          `INSERT INTO public.notifications(id,recipient_id,kind,parameters,created_at,updated_at) VALUES ('${id(1000 + n)}','${id(2)}','${content.kind}',${json(content.parameters)},'${stamp}','${stamp}');`,
      )
      .join("\n");
    const result = await call(
      request,
      `DELETE FROM public.notifications WHERE recipient_id='${id(2)}';${inserts}
      UPDATE public.notifications SET response='declined_blocked',actioned_at='${stamp}',read_at='${stamp}' WHERE id='${id(1000)}';
      UPDATE public.notifications SET response='accepted',actioned_at='${stamp}',read_at='${stamp}' WHERE id='${id(1001)}';`,
    );
    const page = notificationInboxPageSchema.parse(result.data);
    expect(page.items.map((row) => row.content)).toEqual(contents);
    expect(page.items.slice(0, 2).map((row) => row.response)).toEqual([
      "declined_blocked",
      "accepted",
    ]);
  });
  it.each([
    [
      "removed instance membership",
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
      "EB_MEMBERSHIP_REQUIRED",
    ],
    [
      "expired session",
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
      "EB_UNAUTHENTICATED",
    ],
    [
      "disabled identity",
      `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(2)}';`,
      "EB_UNAUTHENTICATED",
    ],
  ])("refuses %s before disclosing history", async (_name, setup, message) => {
    expect(await call(request, setup)).toEqual({
      error: { code: "42501", message },
    });
  });
  it.each([
    null,
    [],
    {},
    { ...request, actorId: id(6) },
    { ...request, recipientId: id(6) },
    { ...request, limit: 1 },
    { ...request, expectedScopeRevision: -1 },
    { ...request, expectedScopeRevision: 1.5 },
    { ...request, expectedScopeRevision: "17" },
    { ...request, expectedScopeRevision: 9007199254740992 },
    { ...request, after: cursor(501) },
    { after: {}, expectedScopeRevision: 17 },
    { after: { ...cursor(501), extra: true }, expectedScopeRevision: 17 },
    { after: { ...cursor(501), id: "bad" }, expectedScopeRevision: 17 },
    ...[
      "2026-02-30T00:00:00.000Z",
      "0000-01-01T00:00:00.000Z",
      "2026-11-15T24:00:00.000Z",
      "2026-11-15T00:00:00Z",
      "2026-11-15T00:00:00.000+00:00",
    ].map((createdAt) => ({
      after: { ...cursor(501), createdAt },
      expectedScopeRevision: 17,
    })),
  ])("rejects malformed or expanded input %#", async (input) => {
    expect(await call(input)).toEqual({
      error: { code: "22023", message: "EB_INVALID_INPUT" },
    });
  });
  it("requires an owned cursor with its exact timestamp and the current revision", async () => {
    expect(await call({ ...request, expectedScopeRevision: 16 })).toEqual({
      error: { code: "P0001", message: "EB_VERSION_CONFLICT" },
    });
    for (const after of [
      cursor(599),
      cursor(800),
      { ...cursor(501), createdAt: "2026-11-14T00:00:00.000Z" },
    ]) {
      expect(await call({ after, expectedScopeRevision: 17 })).toEqual({
        error: { code: "42501", message: "EB_DENIED" },
      });
    }
    const input = { after: cursor(501), expectedScopeRevision: 17 };
    const page = notificationInboxPageSchema.parse((await call(input)).data);
    expect(matchesNotificationInboxPage(input, page, id(2))).toBe(true);
    expect(page.items.map((row) => row.id)).toEqual([id(502), id(503)]);
    expect(
      await call(
        input,
        `UPDATE public.scope_revisions SET revision=18 WHERE kind='personal' AND id='${id(2)}';DELETE FROM public.notifications WHERE id='${id(501)}';`,
      ),
    ).toEqual({ error: { code: "P0001", message: "EB_VERSION_CONFLICT" } });
  });
  it("traverses more than two indexed pages with exact progress and no resource quota", async () => {
    const setup = `DELETE FROM public.notifications WHERE recipient_id='${id(2)}';
      INSERT INTO public.notifications(id,recipient_id,kind,parameters,created_at,updated_at)
      SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${id(2)}','system','{"version":1}','${stamp}','${stamp}' FROM generate_series(1000,1219) n;`;
    const first = notificationInboxPageSchema.parse(
      (await call(request, setup)).data,
    );
    expect(first.items).toHaveLength(100);
    expect(first.nextAfter).toEqual(cursor(1099));
    const a = advanceNotificationInboxPage(request, first, id(2), {
      received: 0,
      totalCount: null,
    });
    const second = notificationInboxPageSchema.parse(
      (await call(a.next, setup)).data,
    );
    expect(second.items).toHaveLength(100);
    expect(second.nextAfter).toEqual(cursor(1199));
    const b = advanceNotificationInboxPage(a.next, second, id(2), a.progress);
    const third = notificationInboxPageSchema.parse(
      (await call(b.next, setup)).data,
    );
    expect(third.items).toHaveLength(20);
    expect(
      advanceNotificationInboxPage(b.next, third, id(2), b.progress),
    ).toEqual({ progress: { received: 220, totalCount: 220 }, next: null });
    expect(
      [...first.items, ...second.items, ...third.items].map((row) => row.id),
    ).toEqual(Array.from({ length: 220 }, (_, n) => id(1000 + n)));
  });
  it("uses actual UTF-8 page bytes and permits a larger single valid notice", async () => {
    const setup = `DELETE FROM public.notifications WHERE recipient_id='${id(2)}';
      INSERT INTO public.notifications(id,recipient_id,kind,parameters,created_at,updated_at)
      SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${id(2)}','system',jsonb_build_object('version',1,'message',repeat('é',300000)),'${stamp}','${stamp}' FROM generate_series(1000,1002) n;`;
    const first = notificationInboxPageSchema.parse(
      (await call(request, setup)).data,
    );
    expect(first.items).toHaveLength(1);
    expect(first.nextAfter).toEqual(cursor(1000));
    // Measure the complete large result in SQL, within the harness's stdout bound.
    const output = await database.sql(`BEGIN;${fixture}${seed}
      DELETE FROM public.notifications WHERE recipient_id='${id(2)}' AND id<>'${id(501)}';
      UPDATE public.notifications SET parameters=jsonb_build_object('version',1,'message',repeat('x',2097152)) WHERE id='${id(501)}';${claims(2)}
      WITH read_result AS MATERIALIZED (SELECT public.fn_notifications_read(${json(request)}) AS value)
      SELECT jsonb_build_object('count',jsonb_array_length(value->'items'),'next',value->'nextAfter',
        'actor',value->'actorId','complete',value#>>'{items,0,content,parameters,message}'=repeat('x',2097152),
        'bytes',octet_length(value::text)) FROM read_result;ROLLBACK;`);
    const larger = z
      .strictObject({
        count: z.number(),
        next: z.null(),
        actor: z.string(),
        complete: z.boolean(),
        bytes: z.number(),
      })
      .parse(JSON.parse(output.split("\n").at(-2) ?? ""));
    expect(larger).toMatchObject({
      count: 1,
      next: null,
      actor: id(2),
      complete: true,
    });
    expect(larger.bytes).toBeGreaterThan(2097152);
  });
  it("refuses an oversized single notice without returning a truncated success", async () => {
    expect(
      await call(
        request,
        `UPDATE public.notifications SET parameters=jsonb_build_object('version',1,'message',repeat('x',8388608)) WHERE id='${id(501)}';`,
      ),
    ).toEqual({
      error: { code: "54000", message: "EB_NOTIFICATION_READ_CAPACITY" },
    });
  });
  it("fails on invalid own content while another recipient's invalid row remains private", async () => {
    expect(
      await call(
        request,
        `UPDATE public.notifications SET parameters='{}' WHERE id='${id(501)}';`,
      ),
    ).toEqual({
      error: { code: "55000", message: "EB_NOTIFICATION_CONTENT_INVALID" },
    });
    expect(
      notificationInboxPageSchema.parse(
        (
          await call(
            request,
            `UPDATE public.notifications SET parameters='{}' WHERE id='${id(599)}';`,
          )
        ).data,
      ).totalCount,
    ).toBe(3);
    const invalid = notificationDigestFixture();
    invalid.totals[0]!.amount++;
    expect(
      await call(
        request,
        `UPDATE public.notifications SET kind='bill-due-digest',parameters=${json(invalid)} WHERE id='${id(501)}';`,
      ),
    ).toEqual({
      error: { code: "55000", message: "EB_NOTIFICATION_CONTENT_INVALID" },
    });
  });
  it("retains table denial and hardened function execution without making read-side writes", async () => {
    for (const role of ["anon", "service_role"])
      expect(
        (await call(request, "", `SET LOCAL ROLE ${role};`)).error?.code,
      ).toBe("42501");
    const output = await database.sql(`BEGIN;${fixture}${seed}${claims(2)}
      SELECT public.fn_notifications_read(${json(request)}) IS NOT NULL;
      DO $assert$ BEGIN
        BEGIN PERFORM count(*) FROM public.notifications;RAISE EXCEPTION 'Unexpected table access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
        BEGIN DELETE FROM public.notifications;RAISE EXCEPTION 'Unexpected table write';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
      END $assert$;RESET ROLE;
      SELECT jsonb_build_object('count',(SELECT count(*) FROM public.notifications),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='personal' AND id='${id(2)}'),'hardened',(SELECT prosecdef AND provolatile='s' AND proconfig=ARRAY['search_path=pg_catalog'] FROM pg_proc WHERE oid='public.fn_notifications_read(jsonb)'::regprocedure));ROLLBACK;`);
    expect(JSON.parse(output.split("\n").at(-2) ?? "")).toEqual({
      count: 4,
      revision: 17,
      hardened: true,
    });
  });
});

describe("local personal notification reader", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("uses the implicit local identity through the restricted application role", async () => {
    const actor = await database.sql(
      "\\set QUIET on\nSET ROLE eb_local_app;SELECT public.fn_initialize_local_identity();",
    );
    const output = await database.sql(
      `BEGIN;INSERT INTO public.notifications(recipient_id,kind,parameters) VALUES ('${actor}','system','{"version":1,"title":"Synthetic local notice"}');SET LOCAL ROLE eb_local_app;SELECT public.fn_notifications_read(${json(request)});ROLLBACK;`,
    );
    const page = notificationInboxPageSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? ""),
    );
    expect(page.actorId).toBe(actor);
    expect(page.items).toHaveLength(1);
    expect(page.unreadCount).toBe(1);
  });
  it("validates all content kinds locally while keeping validation helpers private", async () => {
    const actor = await database.sql(
      "\\set QUIET on\nSET ROLE eb_local_app;SELECT public.fn_initialize_local_identity();",
    );
    const contents = [
      ...notificationNoticeFixtures(),
      { kind: "bill-due-digest", parameters: notificationDigestFixture() },
      { kind: "system", parameters: { version: 1 } },
    ];
    const inserts = contents
      .map(
        (content, n) =>
          `INSERT INTO public.notifications(id,recipient_id,kind,parameters,created_at,updated_at) VALUES ('${id(1000 + n)}','${actor}','${content.kind}',${json(content.parameters)},'${stamp}','${stamp}');`,
      )
      .join("\n");
    const output = await database.sql(
      `BEGIN;${inserts}SET LOCAL ROLE eb_local_app;SELECT public.fn_notifications_read(${json(request)});ROLLBACK;`,
    );
    const page = notificationInboxPageSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? ""),
    );
    expect(page.items.map((row) => row.content)).toEqual(contents);
    expect(
      await database.sql(
        "SELECT NOT has_function_privilege('eb_local_app','eb_private.fn_notification_system_valid(jsonb)','EXECUTE') AND NOT has_function_privilege('eb_local_app','eb_private.fn_notification_notice_valid(text,jsonb)','EXECUTE') AND NOT has_function_privilege('eb_local_app','eb_private.fn_notification_digest_valid(jsonb)','EXECUTE');",
      ),
    ).toBe("t");
  });
});
