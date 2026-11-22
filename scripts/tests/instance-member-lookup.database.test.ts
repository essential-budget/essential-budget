import { readFileSync } from "node:fs";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  parseInstanceMemberLookupResult,
  matchesInstanceMemberLookupResult,
} from "../../packages/core/src/instance-member-lookup.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { createInstanceMemberLookupSession } from "../../packages/platform/src/instance-member-lookup-session.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";

const request = { email: "member2@example.test" };
const seed = `UPDATE auth.users SET email='member'||right(id::text,1)||'@example.test';`;
const captured = z.strictObject({
  data: z.unknown().optional(),
  error: z.strictObject({ code: z.string(), message: z.string() }).optional(),
});
const invoke = (input: unknown) =>
  `public.fn_instance_member_lookup(${json(input)})`;
async function initialize(database: DisposableDatabase) {
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
}

describe("current administrator member lookup", () => {
  let database: DisposableDatabase, instance: string;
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
BEGIN;${fixture}${seed}${setup}${identity}
DO $capture$ DECLARE result jsonb;BEGIN
  BEGIN result:=jsonb_build_object('data',${expression});
  EXCEPTION WHEN OTHERS THEN result:=jsonb_build_object('error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM));END;
  PERFORM set_config('synthetic.result',result::text,true);
END $capture$;
SELECT current_setting('synthetic.result');ROLLBACK;`);
    return captured.parse(JSON.parse(output.split("\n").at(-1) ?? ""));
  }

  async function readerOwner(
    setup: () => string = () => "",
    wrongInstance: () => boolean = () => false,
  ) {
    const scope = createAdapterScope(),
      connection = scope.select({ connectionId: id(5000), mode: "hosted" }),
      lifetime = new AbortController();
    const reads: unknown[] = [];
    const data = createDataAdapter({
      connection,
      scope,
      transport: {
        async execute(input) {
          input.signal.throwIfAborted();
          expect(["bootstrap", "instance-member.lookup"]).toContain(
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
          const output = await call(input.request, setup());
          if (output.error)
            throw databaseFailure(output.error, {
              authority: "user",
              operation: "read",
            });
          const result = parseInstanceMemberLookupResult(output.data);
          return wrongInstance() ? { ...result, instanceId: id(5999) } : result;
        },
      },
    });
    try {
      const context = scope.bind(connection, await data.bootstrap(connection));
      const owner = createInstanceMemberLookupSession({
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
  it("normalizes actual SQL selection through the adapter and immutable owner", async () => {
    const f = await readerOwner();
    try {
      const result = await f.owner.lookup({ email: " MEMBER2@EXAMPLE.TEST " });
      expect(result).toMatchObject({
        actorId: id(1),
        instanceId: instance,
        email: request.email,
        status: "found",
        target: {
          userId: id(2),
          userVersion: 2,
          membershipVersion: 1,
          role: "member",
          active: true,
        },
      });
      expect(f.reads).toEqual([request]);
      expect(Object.isFrozen(result)).toBe(true);
      expect(f.owner.getSnapshot()).toMatchObject({ status: "ready", result });
    } finally {
      f.dispose();
    }
  });
  it("keeps actual missing and nonmember SQL results authorized without a selected identity", async () => {
    const f = await readerOwner();
    try {
      for (const email of ["missing@example.test", "member3@example.test"]) {
        const result = await f.owner.lookup({ email });
        expect(result).toEqual({
          actorId: id(1),
          instanceId: instance,
          email,
          status: "not-found",
        });
        expect(f.owner.getSnapshot().status).toBe("ready");
      }
    } finally {
      f.dispose();
    }
  });
  it("withdraws a prior SQL selection when a duplicate member makes the next lookup ambiguous", async () => {
    let duplicate = false;
    const f = await readerOwner(() =>
      duplicate
        ? `UPDATE auth.users SET email='MEMBER2@example.test' WHERE id='${id(6)}';`
        : "",
    );
    try {
      expect((await f.owner.lookup(request)).status).toBe("found");
      duplicate = true;
      const pending = f.owner.lookup(request);
      expect(f.owner.getSnapshot().result).toBeNull();
      expect(await pending).toEqual({
        actorId: id(1),
        instanceId: instance,
        email: request.email,
        status: "ambiguous",
      });
      expect(f.reads).toHaveLength(2);
    } finally {
      f.dispose();
    }
  });
  it("refreshes actual SQL target versions and active status without mutating prior evidence", async () => {
    let changed = false;
    const f = await readerOwner(() =>
      changed
        ? `UPDATE public.instance_members SET version=version+1 WHERE user_id='${id(2)}';UPDATE public.users SET disabled_at=clock_timestamp(),version=version+1 WHERE id='${id(2)}';`
        : "",
    );
    try {
      const before = await f.owner.lookup(request);
      changed = true;
      const after = await f.owner.lookup(request);
      expect(before).toMatchObject({
        target: { userVersion: 2, membershipVersion: 1, active: true },
      });
      expect(after).toMatchObject({
        target: { userVersion: 3, membershipVersion: 2, active: false },
      });
      expect(f.owner.getSnapshot().result).toBe(after);
    } finally {
      f.dispose();
    }
  });
  it.each(["role", "membership", "session"] as const)(
    "clears selected identity after actual SQL %s loss",
    async (kind) => {
      let revoked = false;
      const f = await readerOwner(() =>
        !revoked
          ? ""
          : kind === "role"
            ? `UPDATE public.instance_members SET role='member',version=version+1 WHERE user_id='${id(1)}';`
            : kind === "membership"
              ? `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`
              : `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
      );
      try {
        await f.owner.lookup(request);
        revoked = true;
        await expect(f.owner.lookup(request)).rejects.toMatchObject({
          code:
            kind === "role"
              ? "denied"
              : kind === "membership"
                ? "membership_required"
                : "unauthenticated",
        });
        expect(f.owner.getSnapshot()).toMatchObject({
          status: "denied",
          request: null,
          result: null,
        });
        expect(f.reads).toHaveLength(2);
      } finally {
        f.dispose();
      }
    },
  );
  it("rejects a real SQL result relabeled for another instance and permits an explicit retry", async () => {
    let wrong = true;
    const f = await readerOwner(
      () => "",
      () => wrong,
    );
    try {
      await expect(f.owner.lookup(request)).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "error",
        result: null,
      });
      wrong = false;
      await expect(f.owner.lookup(request)).resolves.toMatchObject({
        instanceId: instance,
        status: "found",
      });
    } finally {
      f.dispose();
    }
  });

  it("returns one exact current member without financial or Auth metadata", async () => {
    const result = await call();
    expect(result.error).toBeUndefined();
    expect(parseInstanceMemberLookupResult(result.data)).toEqual({
      actorId: id(1),
      instanceId: instance,
      email: request.email,
      status: "found",
      target: {
        userId: id(2),
        userVersion: 2,
        membershipVersion: 1,
        email: request.email,
        role: "member",
        active: true,
      },
    });
    expect(
      matchesInstanceMemberLookupResult(request, result.data, id(1), instance),
    ).toBe(true);
  });

  it("an instance administrator needs no budget membership to identify a member", async () => {
    const result = parseInstanceMemberLookupResult(
      (await call(request, "", claims(5))).data,
    );
    expect(result.actorId).toBe(id(5));
    expect(result.status).toBe("found");
  });

  it("enforces the exact normalized address length boundary", async () => {
    const email =
      "x".repeat(64) +
      "@" +
      "y".repeat(63) +
      "." +
      "z".repeat(63) +
      "." +
      "q".repeat(56) +
      ".test";
    expect(email.length).toBe(254);
    expect(
      parseInstanceMemberLookupResult(
        (
          await call(
            { email },
            `UPDATE auth.users SET email=${json(email)}#>>'{}' WHERE id='${id(2)}';`,
          )
        ).data,
      ).status,
    ).toBe("found");
    expect((await call({ email: email + "x" })).error).toEqual({
      code: "22023",
      message: "EB_INVALID_INPUT",
    });
  });

  it.each([
    `UPDATE auth.users SET deleted_at=clock_timestamp() WHERE id='${id(2)}';`,
    `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
    `UPDATE auth.users SET email='changed@example.test' WHERE id='${id(2)}';`,
  ])("does not retain a disappeared or renamed selection %#", async (setup) => {
    expect((await call(request, setup)).data).toEqual({
      actorId: id(1),
      instanceId: instance,
      email: request.email,
      status: "not-found",
    });
  });

  it.each([1, 5])(
    "can inspect administrator %s without granting reset authority",
    async (n) => {
      const result = parseInstanceMemberLookupResult(
        (await call({ email: `member${n}@example.test` })).data,
      );
      expect(result.status).toBe("found");
      if (result.status !== "found")
        throw new Error("Expected synthetic administrator");
      expect(result.target).toMatchObject({
        userId: id(n),
        role: "administrator",
        active: true,
      });
    },
  );

  it.each(["missing@example.test", "member3@example.test"])(
    "does not expose missing or nonmember account %s",
    async (email) => {
      expect((await call({ email })).data).toEqual({
        actorId: id(1),
        instanceId: instance,
        email,
        status: "not-found",
      });
    },
  );

  it("refuses to select among matching identities, including inactive matches", async () => {
    const result = await call(
      request,
      `UPDATE auth.users SET email='MEMBER2@example.test' WHERE id='${id(6)}';UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(6)}';`,
    );
    expect(result.data).toEqual({
      actorId: id(1),
      instanceId: instance,
      email: request.email,
      status: "ambiguous",
    });
  });

  it("excludes a nonmember duplicate from selection and normalizes the stored email casing", async () => {
    const result = parseInstanceMemberLookupResult(
      (
        await call(
          request,
          `UPDATE auth.users SET email='MEMBER2@example.test' WHERE id IN ('${id(2)}','${id(3)}');`,
        )
      ).data,
    );
    expect(result.status).toBe("found");
    if (result.status !== "found") throw new Error("Expected synthetic member");
    expect(result.target).toMatchObject({
      userId: id(2),
      email: request.email,
    });
  });

  it.each([
    `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(2)}';`,
    `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${id(2)}';`,
  ])(
    "preserves an inactive target as non-authoritative display evidence %#",
    async (setup) => {
      const result = parseInstanceMemberLookupResult(
        (await call(request, setup)).data,
      );
      expect(result.status).toBe("found");
      if (result.status !== "found")
        throw new Error("Expected synthetic member");
      expect(result.target.active).toBe(false);
    },
  );

  it("an expired ban does not make a current member inactive", async () => {
    const result = parseInstanceMemberLookupResult(
      (
        await call(
          request,
          `UPDATE auth.users SET banned_until=clock_timestamp()-interval '1 hour' WHERE id='${id(2)}';`,
        )
      ).data,
    );
    if (result.status !== "found") throw new Error("Expected synthetic member");
    expect(result.target.active).toBe(true);
  });

  it("retains exact safe user and membership versions", async () => {
    const result = parseInstanceMemberLookupResult(
      (
        await call(
          request,
          `UPDATE public.users SET version=9007199254740991 WHERE id='${id(2)}';UPDATE public.instance_members SET version=9007199254740991 WHERE user_id='${id(2)}';`,
        )
      ).data,
    );
    if (result.status !== "found") throw new Error("Expected synthetic member");
    expect(result.target.userVersion).toBe(Number.MAX_SAFE_INTEGER);
    expect(result.target.membershipVersion).toBe(Number.MAX_SAFE_INTEGER);
  });

  it.each([
    null,
    [],
    {},
    { email: null },
    { email: 7 },
    { email: "" },
    { email: "MEMBER2@example.test" },
    { email: " member2@example.test" },
    { email: "member2@example.test " },
    { email: "not-an-address" },
    { email: "member2@example.test\r\nBcc:another@example.test" },
    { email: "member2@example.test,member4@example.test" },
    { ...request, actorId: id(5) },
    { ...request, userId: id(4) },
    { ...request, instanceId: id(9) },
    { ...request, password: "synthetic secret" },
  ])("rejects hostile or noncanonical input %#", async (input) => {
    expect((await call(input)).error).toEqual({
      code: "22023",
      message: "EB_INVALID_INPUT",
    });
  });

  it.each([2, 4, 6])(
    "ordinary member %s has no lookup authority, including a budget owner",
    async (n) => {
      expect((await call(request, "", claims(n))).error).toEqual({
        code: "42501",
        message: "EB_DENIED",
      });
    },
  );

  it("checks authority before reporting malformed selection", async () => {
    expect((await call({ private: "synthetic" }, "", claims(4))).error).toEqual(
      { code: "42501", message: "EB_DENIED" },
    );
  });

  it("a user without current instance membership cannot enumerate members", async () => {
    expect((await call(request, "", claims(3))).error).toEqual({
      code: "42501",
      message: "EB_MEMBERSHIP_REQUIRED",
    });
  });

  it.each([
    `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
    `UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE user_id='${id(1)}';`,
    `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(1)}';`,
    `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id='${id(1)}';`,
    `UPDATE auth.users SET deleted_at=clock_timestamp() WHERE id='${id(1)}';`,
  ])(
    "retires lookup after actor identity or session loss %#",
    async (setup) => {
      expect((await call(request, setup)).error).toEqual({
        code: "42501",
        message: "EB_UNAUTHENTICATED",
      });
    },
  );

  it("rechecks role loss on a later read", async () => {
    expect(
      (
        await call(
          request,
          `UPDATE public.instance_members SET role='member',version=version+1 WHERE user_id='${id(1)}';`,
        )
      ).error,
    ).toEqual({ code: "42501", message: "EB_DENIED" });
  });

  it.each(["anon", "service_role"])(
    "denies direct execution to %s",
    async (role) => {
      expect(
        (await call(request, "", `SET LOCAL ROLE ${role};`)).error?.code,
      ).toBe("42501");
    },
  );

  it("requires current authenticated claims even when execution is granted", async () => {
    expect(
      (await call(request, "", "SET LOCAL ROLE authenticated;")).error,
    ).toEqual({ code: "42501", message: "EB_UNAUTHENTICATED" });
  });

  it("uses a fixed search path, stable snapshot and narrow execution grants", async () => {
    const result = JSON.parse(
      await database.sql(
        `SELECT jsonb_build_object('definer',prosecdef,'volatility',provolatile,'config',proconfig,'authenticated',has_function_privilege('authenticated',oid,'EXECUTE'),'anon',has_function_privilege('anon',oid,'EXECUTE'),'service',has_function_privilege('service_role',oid,'EXECUTE')) FROM pg_proc WHERE oid='public.fn_instance_member_lookup(jsonb)'::regprocedure;`,
      ),
    );
    expect(result).toEqual({
      definer: true,
      volatility: "s",
      config: ["search_path=pg_catalog"],
      authenticated: true,
      anon: false,
      service: false,
    });
  });
});

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "member lookup snapshots under %s",
  (isolation) => {
    it.each(["target-change", "duplicate", "role-loss"] as const)(
      "keeps the %s snapshot coherent",
      async (kind) => {
        const database = await DisposableDatabase.create();
        try {
          await initialize(database);
          await database.sql(fixture + seed);
          const outcomes = await synchronizedSql(database, isolation, [
            {
              prepare: `CREATE FUNCTION pg_temp.read_capture() RETURNS jsonb LANGUAGE plpgsql AS $test$ BEGIN
RETURN jsonb_build_object('data',${invoke(request)});EXCEPTION WHEN insufficient_privilege THEN
IF SQLERRM='EB_DENIED' THEN RETURN jsonb_build_object('error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM));END IF;RAISE;END $test$;
GRANT EXECUTE ON FUNCTION pg_temp.read_capture() TO authenticated;`,
              run: `${claims()}SELECT pg_temp.read_capture()`,
            },
            {
              prepare: "",
              run:
                (kind === "target-change"
                  ? `UPDATE public.instance_members SET version=version+1 WHERE user_id='${id(2)}';UPDATE public.users SET disabled_at=clock_timestamp(),version=version+1 WHERE id='${id(2)}';`
                  : kind === "duplicate"
                    ? `UPDATE auth.users SET email='MEMBER2@example.test' WHERE id='${id(6)}';`
                    : `UPDATE public.instance_members SET role='member',version=version+1 WHERE user_id='${id(1)}';`) +
                "SELECT 'committed'",
            },
          ]);
          expect(outcomes[1]).toBe("committed");
          const read = captured.parse(JSON.parse(outcomes[0]!));
          if (read.error) {
            expect(kind).toBe("role-loss");
            expect(isolation).toBe("READ COMMITTED");
            expect(read.error.message).toBe("EB_DENIED");
          } else {
            const result = parseInstanceMemberLookupResult(read.data);
            if (isolation === "REPEATABLE READ" || kind === "role-loss")
              expect(result).toMatchObject({
                status: "found",
                target: { userVersion: 2, membershipVersion: 1, active: true },
              });
            else if (kind === "duplicate")
              expect(["found", "ambiguous"]).toContain(result.status);
            else {
              expect(result.status).toBe("found");
              if (result.status !== "found")
                throw new Error("Expected synthetic member");
              expect([2, 3]).toContain(result.target.userVersion);
              const changed = result.target.userVersion === 3;
              expect(result.target.membershipVersion).toBe(changed ? 2 : 1);
              expect(result.target.active).toBe(!changed);
            }
          }
          const currentRaw = await database.sql(
            `BEGIN;${claims(5)}SELECT ${invoke(request)};ROLLBACK;`,
          );
          const current = parseInstanceMemberLookupResult(
            JSON.parse(currentRaw.split("\n").at(-2) ?? ""),
          );
          if (kind === "duplicate") expect(current.status).toBe("ambiguous");
          else
            expect(current).toMatchObject({
              status: "found",
              target: {
                userVersion: kind === "target-change" ? 3 : 2,
                membershipVersion: kind === "target-change" ? 2 : 1,
                active: kind !== "target-change",
              },
            });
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
