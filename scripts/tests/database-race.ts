import { setTimeout } from "node:timers/promises";
import type { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";

/** Establish every transaction snapshot before releasing a shared test barrier. */
export async function synchronizedSql(
  database: DisposableDatabase,
  isolation: "READ COMMITTED" | "REPEATABLE READ",
  participants: readonly { prepare: string; run: string }[],
): Promise<string[]> {
  let control: Promise<string> | undefined;
  let workers: Promise<PromiseSettledResult<string>[]> | undefined;
  const waitFor = async (query: string, expected: string) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await database.sql(query)) === expected) return;
      await setTimeout(25);
    }
    throw new Error("Database race barrier timed out");
  };
  try {
    control = database
      .sql(
        "SET application_name = 'synthetic-database-race-control'; SELECT pg_advisory_lock(90213); SELECT pg_sleep(20)",
      )
      .then(
        () => "expired",
        () => "cancelled",
      );
    await waitFor(
      "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND objid = 90213 AND granted",
      "1",
    );
    workers = Promise.allSettled(
      participants.map((participant) =>
        database
          .sql(
            `${participant.prepare}
      BEGIN ISOLATION LEVEL ${isolation};
      SELECT count(*) FROM public.budgets;
      SELECT pg_advisory_xact_lock_shared(90213);
      ${participant.run}; COMMIT;`,
          )
          .then((output) => output.split("\n").at(-2) ?? ""),
      ),
    );
    await waitFor(
      "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND objid = 90213 AND NOT granted",
      String(participants.length),
    );
    const cancelled = await database.sql(
      "SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND usename = current_user AND application_name = 'synthetic-database-race-control' AND query LIKE 'SELECT pg_sleep(20)%' AND pid <> pg_backend_pid()",
    );
    if (cancelled !== "t")
      throw new Error("Database race control identity mismatch");
    const results = (await workers).map((result) => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
    if ((await control) !== "cancelled")
      throw new Error("Database race barrier expired");
    return results;
  } finally {
    if (control) await control;
    if (workers) await workers;
  }
}
