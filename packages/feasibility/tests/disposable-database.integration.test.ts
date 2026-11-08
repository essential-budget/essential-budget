import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../src/disposable-database.js";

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
});
