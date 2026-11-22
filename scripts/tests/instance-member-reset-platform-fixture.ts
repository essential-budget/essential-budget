import { readFileSync } from "node:fs";
import { z } from "zod";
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

const captured = z.strictObject({
  data: z.unknown().optional(),
  error: z.strictObject({ code: z.string(), message: z.string() }).optional(),
});
export async function withResetAdapter(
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
            : call.operation === "instance-member.lookup"
              ? `public.fn_instance_member_lookup(${json(call.request)})`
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
