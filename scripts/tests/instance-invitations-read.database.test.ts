import { readFileSync } from "node:fs";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  advanceInstanceInvitationsPage,
  instanceInvitationsPageSchema,
  matchesInstanceInvitationsPage,
  type InstanceInvitationsRequest,
} from "../../packages/core/src/instance-invitations.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { createInstanceInvitationsSession } from "../../packages/platform/src/instance-invitations-session.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";

const stamp = "2020-01-01T00:00:00.000Z";
const terminal = "2020-01-02T00:00:00.000Z";
const expires = "2020-01-08T00:00:00.000Z";
const request = { after: null, expectedScopeRevision: null };
const cursor = (n: number) => ({ id: id(n), createdAt: stamp });
const seed = `INSERT INTO public.invitations(id,token_digest,created_by,created_at,expires_at)
 SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,lpad(n::text,64,'0'),'${id(1)}','${stamp}','${expires}' FROM generate_series(900,905) n;
 UPDATE public.invitations SET accepted_at='${terminal}',accepted_by='${id(3)}',version=2 WHERE id='${id(901)}';
 UPDATE public.invitations SET revoked_at='${terminal}',version=2 WHERE id='${id(902)}';
 UPDATE public.invitations SET declined_at='${terminal}',version=2 WHERE id='${id(903)}';
 UPDATE public.invitations SET created_at='2019-12-01T00:00:00.000Z',expires_at='9999-01-01T00:00:00.000Z' WHERE id='${id(904)}';
 UPDATE public.invitations SET budget_id='${budget}',budget_role='view' WHERE id='${id(905)}';
 INSERT INTO public.invitations(id,invitation_kind,budget_id,budget_role,recipient_email,created_by)
 VALUES('${id(906)}','named','${budget}','edit','synthetic@example.invalid','${id(1)}');
 UPDATE public.scope_revisions SET revision=17 WHERE kind='personal' AND id IN('${id(1)}','${id(5)}');`;
const pagedSeed = `DELETE FROM public.invitations;
 INSERT INTO public.invitations(id,token_digest,created_by,created_at,expires_at)
 SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,lpad(n::text,64,'0'),'${id(1)}',
 CASE WHEN n<1200 THEN '${stamp}'::timestamptz ELSE '2019-12-01T00:00:00.000Z'::timestamptz END,'${expires}'
 FROM generate_series(1000,1219) n;`;
const captured = z.strictObject({
  data: z.unknown().optional(),
  error: z.strictObject({ code: z.string(), message: z.string() }).optional(),
});
const issue = {
  command: "instance-invitation.issue",
  requestId: id(2500),
  tokenDigest: "ab".repeat(32),
};
const revoke = {
  command: "instance-invitation.revoke",
  requestId: id(2501),
  invitationId: id(900),
  expectedVersion: 1,
};
const invoke = (input: unknown = request) =>
  `public.fn_instance_invitations_read(${json(input)})`;
const capture = (expression: string) => `DO $capture$ DECLARE result jsonb;BEGIN
 BEGIN result:=jsonb_build_object('data',${expression});
 EXCEPTION WHEN OTHERS THEN result:=jsonb_build_object('error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM));END;
 PERFORM set_config('synthetic.result',result::text,true);END $capture$;`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe("current administrator instance invitation reader", () => {
  let database: DisposableDatabase;
  let instance: string;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
    instance = await database.sql(
      "SELECT instance_id FROM eb_private.identity_state;",
    );
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function call(
    input: unknown = request,
    setup = "",
    identity = claims(),
    expression = invoke(input),
  ) {
    const output = await database.sql(`\\set QUIET on
 BEGIN;${fixture}${seed}${setup}${identity}${capture(expression)}
 SELECT current_setting('synthetic.result');ROLLBACK;`);
    return captured.parse(JSON.parse(output.split("\n").at(-1) ?? ""));
  }
  async function readerOwner(
    setup: () => string = () => "",
    wrongInstance: () => boolean = () => false,
  ) {
    const scope = createAdapterScope();
    const connection = scope.select({ connectionId: id(5000), mode: "hosted" });
    const lifetime = new AbortController();
    const reads: unknown[] = [];
    const data = createDataAdapter({
      connection,
      scope,
      transport: {
        async execute(input) {
          input.signal.throwIfAborted();
          expect(["bootstrap", "instance-invitations.read"]).toContain(
            input.operation,
          );
          input.dispatched();
          if (input.operation === "bootstrap") {
            const output = await database.sql(
              `BEGIN;${fixture}${seed}${claims()}SELECT public.fn_session_bootstrap();ROLLBACK;`,
            );
            return JSON.parse(output.split("\n").at(-2) ?? "");
          }
          reads.push(input.request);
          const output = await call(input.request, pagedSeed + setup());
          if (output.error)
            throw databaseFailure(output.error, {
              authority: "user",
              operation: "read",
            });
          const page = instanceInvitationsPageSchema.parse(output.data);
          return wrongInstance() ? { ...page, instanceId: id(5999) } : page;
        },
      },
    });
    try {
      const context = scope.bind(connection, await data.bootstrap(connection));
      const owner = createInstanceInvitationsSession({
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
  it.each([
    {
      name: "fractional cursors",
      expression: "created_at + interval '123 microseconds'",
    },
    {
      name: "same-millisecond UUID order",
      expression:
        "'2020-01-01T00:00:00.000Z'::timestamptz + (right(id::text,12)::integer-1000)*interval '1 microsecond'",
    },
  ])("preserves complete paging for $name", async ({ expression }) => {
    const f = await readerOwner(
      () => `UPDATE public.invitations SET created_at=${expression};`,
    );
    try {
      expect((await f.owner.refresh()).items.map((row) => row.id)).toEqual(
        Array.from({ length: 100 }, (_, n) => id(1000 + n)),
      );
      expect((await f.owner.loadMore()).items).toHaveLength(200);
      const complete = await f.owner.loadMore();
      expect(complete.items.map((row) => row.id)).toEqual(
        Array.from({ length: 220 }, (_, n) => id(1000 + n)),
      );
      expect(complete.nextAfter).toBeNull();
    } finally {
      f.dispose();
    }
  });
  it("replaces the historical reader without rewriting invitation rows", async () => {
    const historical = readFileSync(
      "supabase/migrations/0190_instance_invitations_read.sql",
      "utf8",
    ).replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION");
    const correction = readFileSync(
      "supabase/migrations/0192_instance_invitation_cursor.sql",
      "utf8",
    );
    const snapshot =
      "(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.invitations i)";
    const result = await call(
      request,
      `UPDATE public.invitations SET created_at=created_at+interval '123 microseconds';
       ${historical} DROP INDEX public.idx_invitations_instance_cursor;
       SELECT set_config('synthetic.before',${snapshot}::text,true);${correction}
       SELECT set_config('synthetic.after',${snapshot}::text,true);`,
      claims(),
      `jsonb_build_object('before',current_setting('synthetic.before')::jsonb,'after',current_setting('synthetic.after')::jsonb,'page',${invoke()})`,
    );
    expect(result.error).toBeUndefined();
    const observed = z
      .strictObject({
        before: z.array(z.record(z.string(), z.unknown())),
        after: z.array(z.record(z.string(), z.unknown())),
        page: instanceInvitationsPageSchema,
      })
      .parse(result.data);
    expect(observed.after).toEqual(observed.before);
    expect(observed.after.find((row) => row.id === id(900))?.created_at).toBe(
      "2020-01-01T00:00:00.000123+00:00",
    );
    expect(observed.page.totalCount).toBe(5);
  });
  it("assembles 220 actual SQL rows through the authenticated adapter and immutable owner", async () => {
    const f = await readerOwner();
    try {
      const first = await f.owner.refresh();
      expect(first).toMatchObject({
        actorId: id(1),
        instanceId: instance,
        scopeRevision: 17,
        totalCount: 220,
      });
      expect(first.items).toHaveLength(100);
      expect((await f.owner.loadMore()).items).toHaveLength(200);
      const complete = await f.owner.loadMore();
      expect(complete.items.map((row) => row.id)).toEqual(
        Array.from({ length: 220 }, (_, n) => id(1000 + n)),
      );
      expect(complete.nextAfter).toBeNull();
      expect(Object.isFrozen(complete.items[0])).toBe(true);
      expect(await f.owner.loadMore()).toBe(complete);
      expect(f.reads).toHaveLength(3);
      f.owner.close();
      expect(f.owner.getSnapshot()).toEqual({
        status: "idle",
        invitations: null,
        error: null,
      });
      expect((await f.owner.refresh()).items).toHaveLength(100);
    } finally {
      f.dispose();
    }
  });
  it("withdraws stale continuation after actual revocation and refreshes above the observed revision", async () => {
    let revoked = false;
    const f = await readerOwner(() =>
      revoked
        ? `${claims(5)}SELECT public.fn_instance_invitation_mutate(${json({ ...revoke, invitationId: id(1000) })});RESET ROLE;`
        : "",
    );
    try {
      expect((await f.owner.refresh()).items[0]?.version).toBe(1);
      revoked = true;
      await expect(f.owner.loadMore()).rejects.toMatchObject({
        code: "version_conflict",
      });
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "error",
        invitations: null,
      });
      const current = await f.owner.refresh(18);
      expect(current.scopeRevision).toBe(18);
      expect(current.items[0]).toMatchObject({
        version: 2,
        revokedAt: expect.any(String),
      });
      await expect(f.owner.refresh(19)).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot().invitations).toBeNull();
      await expect(f.owner.refresh()).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.reads[1]).toEqual({
        after: cursor(1099),
        expectedScopeRevision: 17,
      });
      expect(f.reads.slice(2)).toEqual([request, request, request]);
    } finally {
      f.dispose();
    }
  });
  it.each([
    [
      "role",
      `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
      "denied",
    ],
    [
      "membership",
      `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
      "membership_required",
    ],
    [
      "session",
      `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
      "unauthenticated",
    ],
    [
      "identity",
      `UPDATE auth.users SET deleted_at=CURRENT_TIMESTAMP WHERE id='${id(1)}';`,
      "unauthenticated",
    ],
  ] as const)(
    "withdraws actual SQL private history on %s loss",
    async (_label, change, code) => {
      let changed = false;
      const f = await readerOwner(() => (changed ? change : ""));
      try {
        await f.owner.refresh();
        changed = true;
        await expect(f.owner.loadMore()).rejects.toMatchObject({ code });
        expect(f.owner.getSnapshot()).toMatchObject({
          status: "denied",
          invitations: null,
          error: { code },
        });
        expect(f.reads).toHaveLength(2);
      } finally {
        f.dispose();
      }
    },
  );
  it("rejects an actual SQL page relabeled as a different instance and permits explicit recovery", async () => {
    let corrupted = true;
    const f = await readerOwner(
      () => "",
      () => corrupted,
    );
    try {
      await expect(f.owner.refresh()).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot().invitations).toBeNull();
      corrupted = false;
      expect((await f.owner.refresh()).instanceId).toBe(instance);
    } finally {
      f.dispose();
    }
  });
  it.each([1, 5])(
    "returns current lifecycle to administrator %s without requiring budget ownership",
    async (actor) => {
      const result = await call(request, "", claims(actor));
      const page = instanceInvitationsPageSchema.parse(result.data);
      expect(
        matchesInstanceInvitationsPage(request, page, id(actor), instance),
      ).toBe(true);
      expect(page).toMatchObject({
        scopeRevision: 17,
        totalCount: 5,
        after: null,
        nextAfter: null,
      });
      expect(page.items.map((row) => row.id)).toEqual(
        [900, 901, 902, 903, 904].map(id),
      );
      expect(page.items[0]).toEqual({
        id: id(900),
        createdBy: id(1),
        createdAt: stamp,
        expiresAt: expires,
        acceptedAt: null,
        revokedAt: null,
        declinedAt: null,
        version: 1,
      });
      expect(page.items[1]).toMatchObject({ acceptedAt: terminal, version: 2 });
      expect(page.items[2]).toMatchObject({ revokedAt: terminal, version: 2 });
      expect(page.items[3]).toMatchObject({ declinedAt: terminal, version: 2 });
      const serialized = JSON.stringify(page);
      for (const prohibited of [
        "token",
        "digest",
        "recipient",
        "synthetic@example.invalid",
        id(905),
        id(906),
      ])
        expect(serialized).not.toContain(prohibited);
    },
  );
  it("returns UTC milliseconds independently of the session time zone", async () => {
    const result = await call(
      request,
      "SET LOCAL TIME ZONE 'Pacific/Auckland';",
    );
    expect(
      instanceInvitationsPageSchema.parse(result.data).items[0]?.createdAt,
    ).toBe(stamp);
  });
  it("supports empty history and a missing personal revision without manufacturing records", async () => {
    const result = await call(
      request,
      `DELETE FROM public.invitations;DELETE FROM public.scope_revisions WHERE kind='personal' AND id='${id(1)}';`,
    );
    expect(instanceInvitationsPageSchema.parse(result.data)).toMatchObject({
      totalCount: 0,
      items: [],
      scopeRevision: 0,
      nextAfter: null,
    });
  });
  it("traverses 220 rows in stable bounded pages with pinned revision and exact progress", async () => {
    let input: InstanceInvitationsRequest | null = request;
    let progress: { received: number; totalCount: number | null } = {
      received: 0,
      totalCount: null,
    };
    const ids: string[] = [];
    const sizes: number[] = [];
    while (input !== null) {
      expect(sizes.length).toBeLessThan(3);
      const page = instanceInvitationsPageSchema.parse(
        (await call(input, pagedSeed)).data,
      );
      expect(page.scopeRevision).toBe(17);
      expect(page.totalCount).toBe(220);
      ids.push(...page.items.map((row) => row.id));
      sizes.push(page.items.length);
      const advanced = advanceInstanceInvitationsPage(
        input,
        page,
        id(1),
        instance,
        progress,
      );
      progress = advanced.progress;
      input = advanced.next;
    }
    expect(ids).toEqual(Array.from({ length: 220 }, (_, n) => id(n + 1000)));
    expect(sizes).toEqual([100, 100, 20]);
    expect(progress).toEqual({ received: 220, totalCount: 220 });
  });
  it("accepts initial revision pins, numeric integer representations and safe maximum revisions", async () => {
    expect(
      (await call({ ...request, expectedScopeRevision: 17 })).error,
    ).toBeUndefined();
    expect(
      (
        await call(
          request,
          "",
          claims(),
          `public.fn_instance_invitations_read('{"after":null,"expectedScopeRevision":17.0}'::jsonb)`,
        )
      ).error,
    ).toBeUndefined();
    const result = await call(
      { ...request, expectedScopeRevision: Number.MAX_SAFE_INTEGER },
      `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='personal' AND id='${id(1)}';`,
    );
    expect(instanceInvitationsPageSchema.parse(result.data).scopeRevision).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });
  it.each([2, 4, 6])(
    "denies member or budget owner %s before revealing cursor/revision state",
    async (actor) => {
      expect(
        await call(
          { after: cursor(900), expectedScopeRevision: 999 },
          "",
          claims(actor),
        ),
      ).toEqual({ error: { code: "42501", message: "EB_DENIED" } });
    },
  );
  it("denies a live account with no instance membership", async () => {
    expect(await call(request, "", claims(3))).toEqual({
      error: { code: "42501", message: "EB_MEMBERSHIP_REQUIRED" },
    });
  });
  it.each([
    [
      "role loss",
      `UPDATE public.instance_members SET role='member' WHERE user_id='${id(5)}';`,
      "EB_DENIED",
    ],
    [
      "membership loss",
      `DELETE FROM public.instance_members WHERE user_id='${id(5)}';`,
      "EB_MEMBERSHIP_REQUIRED",
    ],
    [
      "session loss",
      `DELETE FROM auth.sessions WHERE user_id='${id(5)}';`,
      "EB_UNAUTHENTICATED",
    ],
    [
      "session expiry",
      `UPDATE auth.sessions SET not_after='2000-01-01' WHERE user_id='${id(5)}';`,
      "EB_UNAUTHENTICATED",
    ],
    [
      "disabled identity",
      `UPDATE public.users SET disabled_at=CURRENT_TIMESTAMP WHERE id='${id(5)}';`,
      "EB_UNAUTHENTICATED",
    ],
    [
      "soft deletion",
      `UPDATE auth.users SET deleted_at=CURRENT_TIMESTAMP WHERE id='${id(5)}';`,
      "EB_UNAUTHENTICATED",
    ],
    [
      "ban",
      `UPDATE auth.users SET banned_until='infinity' WHERE id='${id(5)}';`,
      "EB_UNAUTHENTICATED",
    ],
  ])(
    "rechecks %s before continuation and revision conflicts",
    async (_label, setup, message) => {
      for (const input of [
        request,
        { after: cursor(900), expectedScopeRevision: 17 },
        { after: cursor(900), expectedScopeRevision: 999 },
      ])
        expect(await call(input, setup, claims(5))).toEqual({
          error: { code: "42501", message },
        });
    },
  );
  it("refuses missing or forged active session claims", async () => {
    for (const identity of [
      "SET LOCAL ROLE authenticated;",
      `SET LOCAL ROLE authenticated;SELECT set_config('request.jwt.claims',${json({ sub: id(1), role: "authenticated", session_id: id(105) })}::text,true);`,
    ])
      expect(await call(request, "", identity)).toEqual({
        error: { code: "42501", message: "EB_UNAUTHENTICATED" },
      });
  });
  it.each([
    null,
    [],
    {},
    { after: null },
    { ...request, actorId: id(1) },
    { ...request, instanceId: id(3) },
    { ...request, limit: 1000 },
    { ...request, token: "secret" },
    { ...request, status: "pending" },
    { ...request, expectedScopeRevision: -1 },
    { ...request, expectedScopeRevision: 0.5 },
    { ...request, expectedScopeRevision: "17" },
    { ...request, expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { ...request, after: cursor(900) },
    { after: { ...cursor(900), extra: true }, expectedScopeRevision: 17 },
    { after: { ...cursor(900), id: "invalid" }, expectedScopeRevision: 17 },
    ...[
      null,
      1,
      "2020-01-01T00:00:00Z",
      "2020-01-01T00:00:00.000+00:00",
      "2020-02-30T00:00:00.000Z",
      "2020-01-01T24:00:00.000Z",
      "0000-01-01T00:00:00.000Z",
    ].map((createdAt) => ({
      after: { ...cursor(900), createdAt },
      expectedScopeRevision: 17,
    })),
  ])("rejects malformed or expanded input %#", async (input) => {
    expect(await call(input)).toEqual({
      error: { code: "22023", message: "EB_INVALID_INPUT" },
    });
  });
  it("refuses SQL null request", async () => {
    expect(
      await call(
        request,
        "",
        claims(),
        "public.fn_instance_invitations_read(NULL)",
      ),
    ).toEqual({ error: { code: "22023", message: "EB_INVALID_INPUT" } });
  });
  it.each([
    cursor(999),
    cursor(905),
    cursor(906),
    { ...cursor(900), createdAt: "2020-01-01T00:00:00.001Z" },
  ])(
    "rejects missing, budget-scoped, named or changed cursors %#",
    async (after) => {
      expect(await call({ after, expectedScopeRevision: 17 })).toEqual({
        error: { code: "42501", message: "EB_DENIED" },
      });
    },
  );
  it("rejects changed revisions before considering a stale cursor", async () => {
    expect(
      await call(
        { after: cursor(900), expectedScopeRevision: 16 },
        `DELETE FROM public.invitations WHERE id='${id(900)}';`,
      ),
    ).toEqual({ error: { code: "P0001", message: "EB_VERSION_CONFLICT" } });
  });
  it.each([issue, revoke])(
    "invalidates earlier administrator pages after committed command %#",
    async (command) => {
      const output = await database.sql(`\\set QUIET on
 BEGIN;${fixture}${seed}${claims(5)}SELECT set_config('synthetic.before',${invoke()}::text,true);
 SELECT public.fn_instance_invitation_mutate(${json(command)});
 ${capture(invoke({ after: cursor(900), expectedScopeRevision: 17 }))}
 SELECT jsonb_build_array(current_setting('synthetic.before')::jsonb,current_setting('synthetic.result')::jsonb,${invoke()});ROLLBACK;`);
      const [before, refusal, after] = z
        .tuple([
          instanceInvitationsPageSchema,
          captured,
          instanceInvitationsPageSchema,
        ])
        .parse(JSON.parse(output.split("\n").at(-1) ?? ""));
      expect(before.scopeRevision).toBe(17);
      expect(refusal).toEqual({
        error: { code: "P0001", message: "EB_VERSION_CONFLICT" },
      });
      expect(after.scopeRevision).toBe(18);
      expect(after.totalCount).toBe(command.command.endsWith("issue") ? 6 : 5);
      if (command.command.endsWith("revoke"))
        expect(after.items.find((row) => row.id === id(900))).toMatchObject({
          version: 2,
          revokedAt: expect.any(String),
        });
    },
  );
  it("keeps lifecycle when the issuer loses authority; the row never proves redeemability", async () => {
    const page = instanceInvitationsPageSchema.parse(
      (
        await call(
          request,
          `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
          claims(5),
        )
      ).data,
    );
    expect(page.items[0]).toMatchObject({
      createdBy: id(1),
      version: 1,
      revokedAt: null,
    });
    expect(page.totalCount).toBe(5);
  });
  it("hardens function execution and does not grant direct capability-table reads", async () => {
    for (const role of ["anon", "service_role"])
      await database.sql(`BEGIN;SET LOCAL ROLE ${role};DO $assert$ BEGIN BEGIN PERFORM ${invoke()};
 EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected reader execution';END $assert$;ROLLBACK;`);
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_build_array(prosecdef,provolatile,proconfig) FROM pg_proc WHERE oid='public.fn_instance_invitations_read(jsonb)'::regprocedure;`,
        ),
      ),
    ).toEqual([true, "s", ["search_path=pg_catalog"]]);
    await database.sql(`BEGIN;${fixture}${seed}${claims()}DO $assert$ BEGIN BEGIN PERFORM token_digest FROM public.invitations;
 EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Unexpected direct invitation read';END $assert$;ROLLBACK;`);
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "invitation read snapshots under %s",
  (isolation) => {
    it.each(["issue", "revoke", "role-loss"] as const)(
      "observes consistent %s state",
      async (kind) => {
        const database = await DisposableDatabase.create();
        try {
          await initialize(database);
          await database.sql(fixture + seed);
          const reader = {
            prepare: `CREATE FUNCTION pg_temp.read_capture() RETURNS jsonb LANGUAGE plpgsql AS $test$ BEGIN
 RETURN jsonb_build_object('data',${invoke()});EXCEPTION WHEN insufficient_privilege THEN
 IF SQLERRM='EB_DENIED' THEN RETURN jsonb_build_object('error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM));END IF;RAISE;END $test$;
 GRANT EXECUTE ON FUNCTION pg_temp.read_capture() TO authenticated;`,
            run: `${claims()}SELECT pg_temp.read_capture()`,
          };
          const writer = {
            prepare: "",
            run:
              kind === "role-loss"
                ? `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';SELECT 'committed'`
                : `${claims(5)}SELECT public.fn_instance_invitation_mutate(${json(kind === "issue" ? issue : revoke)});SELECT 'committed'`,
          };
          const outcomes = await synchronizedSql(database, isolation, [
            reader,
            writer,
          ]);
          expect(outcomes[1]).toBe("committed");
          const read = captured.parse(JSON.parse(outcomes[0]!));
          if (read.error) {
            expect(kind).toBe("role-loss");
            expect(isolation).toBe("READ COMMITTED");
            expect(read.error.message).toBe("EB_DENIED");
          } else {
            const page = instanceInvitationsPageSchema.parse(read.data);
            if (isolation === "REPEATABLE READ" || kind === "role-loss")
              expect(page.scopeRevision).toBe(17);
            expect([17, 18]).toContain(page.scopeRevision);
            const changed = page.scopeRevision === 18;
            expect(page.totalCount).toBe(kind === "issue" && changed ? 6 : 5);
            const row = page.items.find((row) => row.id === id(900));
            expect(row?.version).toBe(kind === "revoke" && changed ? 2 : 1);
            expect(row?.revokedAt === null).toBe(
              !(kind === "revoke" && changed),
            );
          }
          const final = await database.sql(
            `BEGIN;${claims(5)}SELECT ${invoke()};ROLLBACK;`,
          );
          const current = instanceInvitationsPageSchema.parse(
            JSON.parse(final.split("\n").at(-2) ?? ""),
          );
          expect(current.scopeRevision).toBe(kind === "role-loss" ? 17 : 18);
          expect(current.totalCount).toBe(kind === "issue" ? 6 : 5);
          if (kind === "role-loss")
            expect(
              await database.sql(
                `SELECT role FROM public.instance_members WHERE user_id='${id(1)}';`,
              ),
            ).toBe("member");
        } finally {
          await database.dispose();
        }
      },
    );
  },
);
