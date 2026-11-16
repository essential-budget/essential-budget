import { readFileSync } from "node:fs";
import { z } from "zod";
import { expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import {
  createDataAdapter,
  type DataTransport,
} from "../../packages/platform/src/data-adapter.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";
import { instanceMemberResetIssueSchema } from "../../packages/core/src/instance-member-reset.js";

const command = instanceMemberResetIssueSchema.parse({
  command: "instance-member-reset.issue",
  requestId: id(4500),
  tokenDigest: "ab".repeat(32),
  target: {
    userId: id(2),
    email: "member2@example.test",
    userVersion: 2,
    membershipVersion: 1,
  },
});
const captured = z.strictObject({
  data: z.unknown().optional(),
  error: z.strictObject({ code: z.string(), message: z.string() }).optional(),
});
async function withAdapter(
  run: (fixture: {
    data: ReturnType<typeof createDataAdapter>;
    context: ReturnType<ReturnType<typeof createAdapterScope>["bind"]>;
    database: DisposableDatabase;
    calls: string[];
    loseNextWrite(): void;
  }) => Promise<void>,
) {
  const database = await DisposableDatabase.create(),
    scope = createAdapterScope();
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(
      `${fixture}UPDATE auth.users SET email='member'||right(id::text,1)||'@example.test';`,
    );
    const connection = scope.select({ connectionId: id(5000), mode: "hosted" }),
      calls: string[] = [];
    let lost = false;
    const transport: DataTransport = {
      async execute(call) {
        call.signal.throwIfAborted();
        calls.push(call.operation);
        const mutation =
          call.operation === "instance-member-reset-issue.mutate";
        const expression =
          call.operation === "bootstrap"
            ? "public.fn_session_bootstrap()"
            : call.operation === "instance-member-reset-issue.read"
              ? `public.fn_instance_member_reset_issue_read(${json(call.request)})`
              : mutation
                ? `public.fn_instance_member_reset_issue(${json(call.request)})`
                : undefined;
        if (!expression)
          throw new Error("Unexpected synthetic reset operation");
        call.dispatched();
        const output = await database.sql(`\\set QUIET on
BEGIN;${claims()}
DO $capture$ DECLARE result jsonb;BEGIN
  BEGIN result:=jsonb_build_object('data',${expression});
  EXCEPTION WHEN OTHERS THEN result:=jsonb_build_object('error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM));END;
  PERFORM set_config('synthetic.result',result::text,true);
END $capture$;
SELECT current_setting('synthetic.result');COMMIT;`);
        const result = captured.parse(
          JSON.parse(output.split("\n").at(-1) ?? ""),
        );
        if (result.error)
          throw databaseFailure(result.error, {
            authority: "user",
            operation: mutation ? "mutation" : "read",
          });
        if (mutation && lost) {
          lost = false;
          throw new Error("Synthetic lost committed reply");
        }
        return result.data;
      },
    };
    const data = createDataAdapter({ connection, scope, transport }),
      context = scope.bind(connection, await data.bootstrap(connection));
    await run({
      data,
      context,
      database,
      calls,
      loseNextWrite() {
        lost = true;
      },
    });
  } finally {
    scope.clear();
    await database.dispose();
  }
}

it("recovers committed issuance without another write and retains the original after supersession", async () => {
  await withAdapter(
    async ({ data, context, database, calls, loseNextWrite }) => {
      await expect(
        data.readInstanceMemberResetIssue(context, command),
      ).resolves.toBeNull();
      loseNextWrite();
      await expect(
        data.issueInstanceMemberReset(context, command),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: command.requestId,
      });
      expect(
        await database.sql(
          "SELECT count(*) FROM eb_private.instance_member_resets;",
        ),
      ).toBe("1");
      const recovered = await data.readInstanceMemberResetIssue(
        context,
        command,
      );
      expect(recovered).toMatchObject({
        actorId: context.userId,
        instanceId: context.instanceId,
        target: command.target,
      });
      expect(recovered).not.toHaveProperty("tokenDigest");
      const reads = calls.filter(
        (operation) => operation === "instance-member-reset-issue.read",
      ).length;
      const newer = await data.issueInstanceMemberReset(context, {
        ...command,
        requestId: id(4502),
        tokenDigest: "cd".repeat(32),
      });
      expect(newer.resetId).not.toBe(recovered?.resetId);
      await expect(
        data.readInstanceMemberResetIssue(context, command),
      ).resolves.toEqual(recovered);
      expect(
        calls.filter(
          (operation) => operation === "instance-member-reset-issue.mutate",
        ),
      ).toHaveLength(2);
      expect(
        calls.filter(
          (operation) => operation === "instance-member-reset-issue.read",
        ),
      ).toHaveLength(reads + 1);
      expect(
        await database.sql(
          `SELECT state FROM eb_private.instance_member_resets WHERE request_id='${command.requestId}';`,
        ),
      ).toBe("superseded");
      expect(
        await database.sql(
          "SELECT count(*) FROM eb_private.instance_member_resets;",
        ),
      ).toBe("2");
    },
  );
});

it.each([
  [
    "administrator role",
    `UPDATE public.instance_members SET role='member',version=version+1 WHERE user_id='${id(1)}';`,
    "denied",
  ],
  [
    "session",
    `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
    "unauthenticated",
  ],
] as const)(
  "requires current %s when recovering a historical receipt",
  async (_name, change, code) => {
    await withAdapter(async ({ data, context, database }) => {
      await data.issueInstanceMemberReset(context, command);
      await database.sql(change);
      await expect(
        data.readInstanceMemberResetIssue(context, command),
      ).rejects.toMatchObject({ code });
      expect(
        await database.sql(
          "SELECT count(*) FROM eb_private.instance_member_resets;",
        ),
      ).toBe("1");
    });
  },
);

it("refuses changed original intent while preserving the committed receipt", async () => {
  await withAdapter(async ({ data, context, database }) => {
    const receipt = await data.issueInstanceMemberReset(context, command);
    await expect(
      data.readInstanceMemberResetIssue(context, {
        ...command,
        tokenDigest: "ef".repeat(32),
      }),
    ).rejects.toMatchObject({ code: "duplicate_request_mismatch" });
    await expect(
      data.readInstanceMemberResetIssue(context, command),
    ).resolves.toEqual(receipt);
    expect(
      await database.sql(
        "SELECT count(*) FROM eb_private.instance_member_resets;",
      ),
    ).toBe("1");
  });
});
