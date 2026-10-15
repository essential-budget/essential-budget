import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import {
  cp,
  mkdtemp,
  mkdir,
  writeFile,
  access,
  rm,
  readFile,
  realpath,
  readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join, basename, dirname } from "node:path";
import { setTimeout } from "node:timers/promises";
import { createServer } from "node:net";
import { z } from "zod";
import { expect, it } from "vitest";

async function unusedLoopbackPort(): Promise<number> {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No local test port");
  server.close();
  await once(server, "close");
  return address.port;
}

it.each(
  process.platform === "linux" ? ["normal", "forced cleanup"] : ["normal"],
)(
  "drives a packaged native window, file seam, database write, shutdown and relaunch (%s)",
  async (ending) => {
    if (!["darwin", "linux", "win32"].includes(process.platform))
      throw new Error("Unsupported native scenario platform");
    const root = await realpath(await mkdtemp(join(tmpdir(), "eb probe á-")));
    await writeFile(
      join(root, ".disposable-probe"),
      "essential-budget-native-probe-v1",
    );
    await writeFile(join(root, "selected.txt"), "synthetic file selection");
    if (process.platform === "win32") {
      await writeFile(
        join(root, ".probe-port"),
        String(await unusedLoopbackPort()),
      );
      await writeFile(
        join(root, ".probe-password"),
        randomBytes(32).toString("hex"),
      );
    }
    let executable: string;
    let databaseControl: string;
    if (process.platform === "darwin") {
      const app = join(root, "Essential Budget Native Probe.app");
      await cp(
        resolve(
          "src-tauri/target/debug/bundle/macos/Essential Budget Native Probe.app",
        ),
        app,
        { recursive: true },
      );
      executable = join(app, "Contents/MacOS/essential-budget-native-probe");
      databaseControl = join(app, "Contents/Resources/postgres/bin/pg_ctl");
    } else if (process.platform === "linux") {
      const directory = resolve("src-tauri/target/debug/bundle/deb");
      const [packageName] = z
        .tuple([z.string()])
        .parse(
          (await readdir(directory)).filter((name) => name.endsWith(".deb")),
        );
      execFileSync(
        "dpkg-deb",
        ["--extract", join(directory, packageName), root],
        {
          stdio: "ignore",
        },
      );
      executable = join(root, "usr/bin/essential-budget-native-probe");
      databaseControl = join(
        root,
        "usr/lib/Essential Budget Native Probe/postgres/bin/pg_ctl",
      );
    } else {
      const directory = resolve("src-tauri/target/debug/bundle/msi");
      const [packageName] = z
        .tuple([z.string()])
        .parse(
          (await readdir(directory)).filter((name) => name.endsWith(".msi")),
        );
      execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          resolve("extract-windows-package.ps1"),
          "-Package",
          join(directory, packageName),
          "-Destination",
          root,
        ],
        { stdio: "ignore", timeout: 70_000 },
      );
      const [binary] = z
        .tuple([z.string()])
        .parse(
          (await readdir(root, { recursive: true })).filter(
            (name) => basename(name) === "essential-budget-native-probe.exe",
          ),
        );
      executable = join(root, binary);
      databaseControl = join(dirname(executable), "postgres/bin/pg_ctl.exe");
    }
    const port = await unusedLoopbackPort();
    const endpoint = `http://127.0.0.1:${port}`;
    let child: ChildProcess | undefined;
    let diagnostic = "";

    async function request(
      path: string,
      method = "GET",
      body?: unknown,
    ): Promise<unknown> {
      const response = await fetch(`${endpoint}${path}`, {
        method,
        headers: { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok)
        throw new Error(`Native WebDriver HTTP ${response.status}`);
      return response.json();
    }

    async function launch(): Promise<string> {
      await rm(join(root, ".probe-ready"), { force: true });
      child = spawn(executable, [], {
        env: {
          ...process.env,
          EB_NATIVE_PROBE_ROOT: root,
          TAURI_WEBDRIVER_PORT: String(port),
          PGHOSTADDR: "203.0.113.1",
          PGHOST: "unused.invalid",
          PGSERVICE: "unused-synthetic-service",
          PGPASSWORD: "synthetic-invalid-inherited-password",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      for (const stream of [child.stdout, child.stderr]) {
        stream?.setEncoding("utf8");
        stream?.on("data", (chunk: string) => {
          diagnostic = (diagnostic + chunk).slice(-32_768);
        });
      }
      await expect
        .poll(
          async () => {
            if (child?.exitCode !== null) return false;
            try {
              const status = z
                .object({ value: z.object({ ready: z.boolean() }) })
                .parse(await request("/status"));
              return (
                status.value.ready &&
                (await readFile(join(root, ".probe-ready"), "utf8")) ===
                  "essential-budget-native-ready-v1"
              );
            } catch {
              return false;
            }
          },
          { timeout: 30_000 },
        )
        .toBe(true);
      const session = z
        .object({ value: z.object({ sessionId: z.string() }) })
        .parse(
          await request("/session", "POST", {
            capabilities: { alwaysMatch: {} },
          }),
        ).value.sessionId;
      await expect
        .poll(
          async () => {
            await element(session, 'body[data-probe-ready="true"]');
            return true;
          },
          { timeout: 10_000 },
        )
        .toBe(true);
      return session;
    }

    async function element(session: string, selector: string): Promise<string> {
      return z
        .object({
          value: z.object({
            "element-6066-11e4-a52e-4f735466cecf": z.string(),
          }),
        })
        .parse(
          await request(`/session/${session}/element`, "POST", {
            using: "css selector",
            value: selector,
          }),
        ).value["element-6066-11e4-a52e-4f735466cecf"];
    }

    async function clickAndExpect(
      session: string,
      selector: string,
      expected: string,
    ): Promise<void> {
      const button = await element(session, selector);
      await request(`/session/${session}/element/${button}/click`, "POST", {});
      await expect
        .poll(
          async () => {
            const result = await element(session, "#result");
            return z
              .object({ value: z.string() })
              .parse(
                await request(`/session/${session}/element/${result}/text`),
              ).value;
          },
          { timeout: 10_000 },
        )
        .toBe(expected);
    }

    async function quit(session: string): Promise<void> {
      if (!child) throw new Error("Native process is not running");
      const exited = once(child, "exit");
      const button = await element(session, "#quit");
      await request(
        `/session/${session}/element/${button}/click`,
        "POST",
        {},
      ).catch((error: unknown) => {
        diagnostic += `Native quit request: ${error instanceof Error ? error.message : "failed"}\n`;
      });
      const exit = await Promise.race([
        exited,
        setTimeout(10_000, undefined, { ref: false }).then(async () => {
          try {
            const result = await element(session, "#result");
            const value = z
              .object({ value: z.string() })
              .parse(
                await request(`/session/${session}/element/${result}/text`),
              ).value;
            diagnostic += `Native quit result: ${value}\n`;
          } catch {
            diagnostic += "Native quit result unavailable\n";
          }
          throw new Error("Native quit timed out");
        }),
      ]);
      expect(exit).toEqual([0, null]);
      await expect(
        access(join(root, "data/postmaster.pid")),
      ).rejects.toMatchObject({
        code: "ENOENT",
      });
      child = undefined;
    }

    async function cleanup(): Promise<void> {
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, "exit");
        child.kill("SIGTERM");
        await Promise.race([
          exited,
          setTimeout(10_000, undefined, { ref: false }).then(() => {
            throw new Error(
              "Native process cleanup timed out; fixture retained",
            );
          }),
        ]);
      }
      // On failure, stop only this freshly allocated, marked cluster. Never use a
      // global process kill or a database connection supplied by the environment.
      if (
        (await readFile(join(root, ".disposable-probe"), "utf8")) ===
        "essential-budget-native-probe-v1"
      ) {
        try {
          await access(join(root, "data/postmaster.pid"));
          execFileSync(
            databaseControl,
            ["-D", join(root, "data"), "stop", "-m", "fast", "-w"],
            { encoding: "utf8", timeout: 10_000, maxBuffer: 32_768 },
          );
        } catch (error) {
          const output = z
            .object({
              stdout: z.string().nullable().optional(),
              stderr: z.string().nullable().optional(),
            })
            .safeParse(error);
          diagnostic = (
            diagnostic +
            (error instanceof Error
              ? error.message
              : "Database cleanup error") +
            (output.success
              ? `${output.data.stdout ?? ""}${output.data.stderr ?? ""}`
              : "")
          ).slice(-32_768);
          // Refuse deleting a possibly live cluster if shutdown did not succeed.
        }
        try {
          await access(join(root, "data/postmaster.pid"));
        } catch (error) {
          if (!z.object({ code: z.literal("ENOENT") }).safeParse(error).success)
            throw error;
          await rm(root, { recursive: true });
          return;
        }
        throw new Error("Native database cleanup failed; fixture retained");
      }
      throw new Error("Native fixture marker changed; fixture retained");
    }

    const failures: unknown[] = [];
    try {
      let session = await launch();
      await clickAndExpect(session, "#pick", "synthetic file selection");
      await clickAndExpect(session, "#write", "CREATE TABLE\nINSERT 0 1\n125");
      await quit(session);
      session = await launch();
      await clickAndExpect(session, "#read", "125");
      if (ending === "normal") {
        await quit(session);
      } else {
        if (!child) throw new Error("Native process is not running");
        const exited = once(child, "exit");
        child.kill("SIGKILL");
        const exit = await Promise.race([
          exited,
          setTimeout(10_000, undefined, { ref: false }).then(() => {
            throw new Error("Forced native exit timed out");
          }),
        ]);
        expect(exit).toEqual([null, "SIGKILL"]);
        await expect(
          access(join(root, "data/postmaster.pid")),
        ).resolves.toBeUndefined();
        child = undefined;
      }
    } catch (error) {
      failures.push(error);
    } finally {
      await cleanup().catch((error: unknown) => {
        failures.push(error);
      });
    }
    if (failures.length) {
      const logs = resolve("../../.local");
      await mkdir(logs, { recursive: true })
        .then(() =>
          writeFile(
            join(logs, `native-probe-${process.platform}-${Date.now()}.log`),
            diagnostic,
          ),
        )
        .catch((diagnosticError: unknown) => failures.push(diagnosticError));
      throw new AggregateError(failures, "Native probe or cleanup failed");
    }
    await expect(access(root)).rejects.toMatchObject({ code: "ENOENT" });
  },
);
