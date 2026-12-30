import type * as ChildProcess from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DisposableDatabase } from "../src/disposable-database.js";

const started = vi.hoisted(() => ({ processes: 0 }));
vi.mock("node:child_process", async (original) => {
  const actual = await original<typeof ChildProcess>();
  return {
    ...actual,
    execFile: new Proxy(actual.execFile, {
      apply(target, self, args) {
        started.processes++;
        return Reflect.apply(target, self, args);
      },
    }),
    spawn: new Proxy(actual.spawn, {
      apply(target, self, args) {
        started.processes++;
        return Reflect.apply(target, self, args);
      },
    }),
  };
});

describe("isolated real PostgreSQL", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("uses PostgreSQL 17 with no TCP listener and supports the shared extension", async () => {
    expect(await database.sql("SHOW server_version_num")).toMatch(/^17\d{4}$/);
    expect(await database.sql("SHOW listen_addresses")).toBe("");
    await database.sql("CREATE EXTENSION pg_trgm");
    expect(await database.sql("SELECT similarity('budget', 'budget')")).toBe(
      "1",
    );
  });

  it("refuses a foreign run and preserves data, then resets only the fixture schema", async () => {
    await database.sql(
      "CREATE TABLE eb_fixture.sentinel (amount integer); INSERT INTO eb_fixture.sentinel VALUES (125)",
    );
    await expect(database.reset(randomUUID())).rejects.toThrow();
    expect(await database.sql("SELECT amount FROM eb_fixture.sentinel")).toBe(
      "125",
    );
    await database.reset();
    expect(
      await database.sql(
        "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'eb_fixture'",
      ),
    ).toBe("0");
    expect(
      await database.sql("SELECT count(*) FROM eb_test_guard.identity"),
    ).toBe("1");
  });

  it("refuses reset when its database marker is missing", async () => {
    await database.sql(
      "CREATE TABLE eb_fixture.sentinel (amount integer); INSERT INTO eb_fixture.sentinel VALUES (250); DELETE FROM eb_test_guard.identity",
    );
    await expect(database.reset()).rejects.toThrow();
    expect(await database.sql("SELECT amount FROM eb_fixture.sentinel")).toBe(
      "250",
    );
  });

  it("keeps a second disposable database isolated from the first", async () => {
    const second = await DisposableDatabase.create();
    try {
      await second.sql(
        "CREATE TABLE eb_fixture.sentinel (amount integer); INSERT INTO eb_fixture.sentinel VALUES (500)",
      );
      await second.reset();
      expect(await database.sql("SELECT amount FROM eb_fixture.sentinel")).toBe(
        "250",
      );
      await expect(
        second.reset("'; DROP SCHEMA eb_fixture CASCADE; --"),
      ).rejects.toThrow();
      expect(
        await second.sql("SELECT count(*) FROM eb_test_guard.identity"),
      ).toBe("1");
    } finally {
      await second.dispose();
    }
  });

  it("starts no Docker process for sequential statements", async () => {
    await database.sql("SELECT 1");
    const before = started.processes;
    expect(before).toBeGreaterThan(0);
    for (let value = 0; value < 5; value++)
      expect(await database.sql(`SELECT ${value}`)).toBe(String(value));
    expect(started.processes).toBe(before);
  });

  it("gives every statement a new connection without earlier session state", async () => {
    const pid = await database.sql(
      "SET application_name='synthetic-leak';CREATE TEMP TABLE leaked();SELECT set_config('synthetic.leak','1',false);DO $$ BEGIN PERFORM pg_advisory_lock(7);END $$;SET ROLE pg_monitor;SELECT 'pid='||pg_backend_pid()",
    );
    expect(pid).toMatch(/pid=\d+$/);
    expect(
      await database.sql(
        `SELECT current_user,current_setting('application_name'),coalesce(current_setting('synthetic.leak',true),''),to_regclass('pg_temp.leaked') IS NULL,pg_try_advisory_lock(7),pg_backend_pid()<>${pid.split("=").at(-1)}`,
      ),
    ).toBe("eb_test|psql||t|t|t");
  });

  it("runs concurrent statements on separate connections", async () => {
    const replies = await Promise.all(
      [1, 2, 3].map((value) =>
        database.sql(
          `SELECT ${value} FROM pg_sleep(0.3);SELECT pg_backend_pid()`,
        ),
      ),
    );
    expect(replies.map((reply) => reply.split("\n")[0])).toEqual([
      "1",
      "2",
      "3",
    ]);
    expect(new Set(replies.map((reply) => reply.split("\n")[1])).size).toBe(3);
  });

  it("rolls back a failed statement and keeps the next reply aligned", async () => {
    // The unread remainder exceeds psql's and the pipe's buffers.
    const unread = "SELECT 'unread';\n".repeat(50_000);
    await expect(
      database.sql(
        `BEGIN;CREATE TABLE eb_fixture.partial();SELECT 1/0;\n${unread}`,
      ),
    ).rejects.toThrow("Disposable database: docker exec failed");
    expect(
      await database.sql("SELECT to_regclass('eb_fixture.partial') IS NULL"),
    ).toBe("t");
  });

  it("preserves multibyte text, blank output and large statements", async () => {
    expect(await database.sql("SELECT 'año €🪙'")).toBe("año €🪙");
    expect(await database.sql("SELECT 1 WHERE false")).toBe("");
    const text = "ñ".repeat(200_000);
    expect(await database.sql(`SELECT '${text}'`)).toBe(text);
  });

  it("refuses oversized output without affecting the next statement", async () => {
    await expect(
      database.sql("SELECT repeat('x', 2 * 1024 * 1024)"),
    ).rejects.toThrow("Disposable database: docker exec failed");
    expect(await database.sql("SELECT 'next'")).toBe("next");
  });

  it("rejects active and later statements once the container is removed", async () => {
    const removed = await DisposableDatabase.create();
    const active = expect(removed.sql("SELECT pg_sleep(20)")).rejects.toThrow(
      "Disposable database: docker exec failed",
    );
    try {
      await expect
        .poll(
          () =>
            removed.sql(
              "SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%pg_sleep(20)%' AND pid<>pg_backend_pid()",
            ),
          { timeout: 15_000 },
        )
        .toBe("1");
    } finally {
      await removed.dispose();
    }
    await active;
    await expect(removed.sql("SELECT 1")).rejects.toThrow(
      "Disposable database: docker inspect failed",
    );
  });
});
