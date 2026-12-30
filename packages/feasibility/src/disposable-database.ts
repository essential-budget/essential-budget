import {
  execFile,
  spawn,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { randomUUID } from "node:crypto";
import { Socket } from "node:net";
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

const timeoutMs = 30_000;
const maximumOutputBytes = 1024 * 1024;
const daemon = [
  "--host",
  process.platform === "win32"
    ? "npipe:////./pipe/docker_engine"
    : "unix:///var/run/docker.sock",
];

// This boundary accepts neither connection URLs nor existing container names.
// Docker output may contain machine details: errors expose only the operation.
function failed(operation: string): Error {
  return new Error(`Disposable database: docker ${operation} failed`);
}

async function docker(operation: string, ...args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "docker",
      [...daemon, operation, ...args],
      { timeout: timeoutMs, maxBuffer: maximumOutputBytes },
      (error, stdout) => {
        if (error) reject(failed(operation));
        else resolve(stdout.trim());
      },
    );
  });
}

// Starting a Docker process costs far more than running a statement, so one
// shell stays open per concurrent caller. Each statement still gets its own
// psql process and connection: roles, settings, locks and temporary tables
// never reach the next one. The request line carries a reply marker, the run
// token and the statement's byte count. Draining what a failed psql left unread
// keeps the following request aligned.
const statementLoop = `while read -r marker token size; do
  head -c "$size" | {
    psql --no-psqlrc --tuples-only --no-align --set=ON_ERROR_STOP=1 \\
      --set=run_token="$token" --username ${databaseUser} --dbname ${databaseName} 2>/dev/null
    status=$?
    cat >/dev/null
    exit "$status"
  }
  printf '\\n%s %s\\n' "$marker" "$?"
done`;

class StatementShell {
  private readonly child: ChildProcessWithoutNullStreams;
  private receive: (chunk: string) => void = () => {};
  private fail: () => void = () => {};
  usable = true;

  constructor(containerId: string) {
    this.child = spawn("docker", [
      ...daemon,
      "exec",
      "--interactive",
      containerId,
      "sh",
      "-c",
      statementLoop,
    ]);
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => this.receive(chunk));
    this.child.stderr.resume();
    this.child.stdin.on("error", () => this.close());
    this.child.on("error", () => this.close());
    this.child.on("close", () => this.close());
  }

  async run(statement: string, token: string): Promise<string> {
    const marker = randomUUID();
    const reply = new RegExp(`\\n${marker} (\\d+)\\n$`);
    this.hold(true);
    let timer: NodeJS.Timeout | undefined;
    try {
      return await new Promise<string>((resolve, reject) => {
        let output = "";
        let bytes = 0;
        this.fail = () => reject(failed("exec"));
        if (!this.usable) return this.fail();
        timer = globalThis.setTimeout(() => this.close(), timeoutMs);
        this.receive = (chunk) => {
          output += chunk;
          bytes += Buffer.byteLength(chunk);
          const status = reply.exec(output.slice(-marker.length - 8));
          if (bytes > maximumOutputBytes) this.close();
          else if (status?.[1] === "0")
            resolve(output.slice(0, -status[0].length).trim());
          else if (status) this.fail();
        };
        this.child.stdin.write(
          `${marker} ${token} ${Buffer.byteLength(statement)}\n${statement}`,
        );
      });
    } finally {
      clearTimeout(timer);
      this.receive = () => {};
      this.fail = () => {};
      this.hold(false);
    }
  }

  close(): void {
    this.usable = false;
    this.child.kill();
    this.fail();
  }

  // An idle shell must not keep a finished test process alive.
  private hold(active: boolean): void {
    const { child } = this;
    for (const handle of [child, child.stdin, child.stdout, child.stderr])
      if (handle === child || handle instanceof Socket)
        if (active) handle.ref();
        else handle.unref();
  }
}

export class DisposableDatabase {
  private readonly idle: StatementShell[] = [];
  private disposed = false;

  private constructor(private readonly target: DisposableTarget) {}

  static async create(): Promise<DisposableDatabase> {
    const token = randomUUID();
    const id = containerIdSchema.parse(
      await docker(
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
      ),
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
            (await docker("exec", id, "cat", "/proc/1/comm")) !== "postgres"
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
      await docker("inspect", this.target.id),
    );
    assertDisposableTarget(inspection, this.target);
  }

  async sql(statement: string, token = this.target.token): Promise<string> {
    runTokenSchema.parse(token);
    let shell = this.idle.pop();
    while (shell && !shell.usable) shell = this.idle.pop();
    if (!shell) {
      // A shell stays bound to the container inspected here.
      await this.assertOwned();
      shell = new StatementShell(this.target.id);
    }
    try {
      return await shell.run(statement, token);
    } finally {
      if (this.disposed) shell.close();
      else this.idle.push(shell);
    }
  }

  async reset(token = this.target.token): Promise<void> {
    // Verify the database identity and reset in one transaction, holding the
    // marker lock until commit. psql quotes the supplied token as a SQL literal.
    await this.assertOwned();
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
    this.disposed = true;
    for (const shell of this.idle.splice(0)) shell.close();
    await docker("rm", "--force", this.target.id);
  }
}
