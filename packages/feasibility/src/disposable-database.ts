import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import {
  assertDisposableTarget,
  containerIdSchema,
  databaseName,
  databaseUser,
  imageReference,
  runLabel,
  runTokenSchema,
  type DisposableTarget,
} from "./disposable-target.js";

// This boundary accepts neither connection URLs nor existing container names.
// Docker output may contain machine details: errors expose only the operation.
async function docker(args: string[], input = ""): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "docker",
      [
        "--host",
        process.platform === "win32"
          ? "npipe:////./pipe/docker_engine"
          : "unix:///var/run/docker.sock",
        ...args,
      ],
      { timeout: 30_000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error)
          reject(new Error(`Disposable database: docker ${args[0]} failed`));
        else resolve(stdout.trim());
      },
    );
    child.stdin?.on("error", () => {
      // execFile's completion callback owns the failure result, including EPIPE.
    });
    child.stdin?.end(input);
  });
}

export class DisposableDatabase {
  private constructor(private readonly target: DisposableTarget) {}

  static async create(): Promise<DisposableDatabase> {
    const token = randomUUID();
    const id = containerIdSchema.parse(
      await docker([
        "run",
        "--detach",
        "--pull=never",
        "--name",
        `eb-feasibility-${token}`,
        "--label",
        `${runLabel}=${token}`,
        "--network",
        "none",
        "--tmpfs",
        "/var/lib/postgresql/data:rw,noexec,nosuid,size=256m",
        "--env",
        "POSTGRES_HOST_AUTH_METHOD=trust",
        "--env",
        `POSTGRES_DB=${databaseName}`,
        "--env",
        `POSTGRES_USER=${databaseUser}`,
        imageReference,
        "-c",
        "listen_addresses=",
      ]),
    );
    const database = new DisposableDatabase({ id, token });
    try {
      await database.assertOwned();
      let ready = false;
      for (let attempt = 0; attempt < 40; attempt++) {
        try {
          // The image starts a temporary server during initialization. Wait for
          // PostgreSQL to replace the entrypoint as PID 1 before accepting it.
          if (
            (await docker(["exec", id, "cat", "/proc/1/comm"])) !== "postgres"
          ) {
            await setTimeout(250);
            continue;
          }
          await database.sql("SELECT 1");
          ready = true;
          break;
        } catch {
          await setTimeout(250);
        }
      }
      if (!ready) throw new Error("Disposable database readiness timed out");
      await database.sql(`
        CREATE SCHEMA eb_test_guard;
        CREATE TABLE eb_test_guard.identity (token uuid PRIMARY KEY);
        INSERT INTO eb_test_guard.identity VALUES (:'run_token');
        CREATE SCHEMA eb_fixture;
      `);
      return database;
    } catch (error) {
      await database.dispose();
      throw error;
    }
  }

  private async assertOwned(): Promise<void> {
    const inspection: unknown = JSON.parse(
      await docker(["inspect", this.target.id]),
    );
    assertDisposableTarget(inspection, this.target);
  }

  async sql(statement: string, token = this.target.token): Promise<string> {
    runTokenSchema.parse(token);
    await this.assertOwned();
    return docker(
      [
        "exec",
        "--interactive",
        this.target.id,
        "psql",
        "--no-psqlrc",
        "--tuples-only",
        "--no-align",
        "--set=ON_ERROR_STOP=1",
        `--set=run_token=${token}`,
        "--username",
        databaseUser,
        "--dbname",
        databaseName,
      ],
      statement,
    );
  }

  async reset(token = this.target.token): Promise<void> {
    // Verify the database identity and reset in one transaction, holding the
    // marker lock until commit. psql quotes the supplied token as a SQL literal.
    await this.sql(
      `
      BEGIN;
      SELECT set_config('eb_test.run_token', :'run_token', true);
      LOCK TABLE eb_test_guard.identity IN EXCLUSIVE MODE;
      DO $guard$
      BEGIN
        IF current_database() <> 'eb_feasibility'
          OR current_user <> 'eb_test'
          OR (SELECT count(*) FROM eb_test_guard.identity) <> 1
          OR NOT EXISTS (
            SELECT 1 FROM eb_test_guard.identity
            WHERE token = current_setting('eb_test.run_token')::uuid
          ) THEN
          RAISE EXCEPTION 'Disposable database identity mismatch';
        END IF;
      END
      $guard$;
      DROP SCHEMA eb_fixture CASCADE;
      CREATE SCHEMA eb_fixture;
      COMMIT;
    `,
      token,
    );
  }

  async dispose(): Promise<void> {
    await this.assertOwned();
    await docker(["rm", "--force", this.target.id]);
  }
}
