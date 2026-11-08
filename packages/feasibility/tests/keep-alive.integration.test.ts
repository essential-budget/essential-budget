import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../src/disposable-database.js";

describe("isolated observation SQL", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql("CREATE ROLE anon; CREATE ROLE authenticated");
    await database.sql(
      await readFile(
        new URL("../probes/keep-alive.sql", import.meta.url),
        "utf8",
      ),
    );
    await database.sql(`INSERT INTO eb_observation.settings VALUES (
      true, 'desktop', now() - interval '1 hour', now() + interval '1 hour',
      '11111111-1111-4111-8111-111111111111', 'https://example.invalid', 'synthetic-publishable'
    )`);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("records an authorized synthetic receipt atomically", async () => {
    expect(
      await database.sql(
        "SET ROLE anon; SELECT public.fn_eb_observation_ping('11111111-1111-4111-8111-111111111111')",
      ),
    ).toContain("t");
    expect(
      await database.sql("SELECT count(*) FROM eb_observation.receipts"),
    ).toBe("1");
  });
  it("denies direct reads and writes and a foreign capability without adding receipts", async () => {
    for (const query of [
      "SELECT * FROM eb_observation.settings",
      "INSERT INTO eb_observation.receipts DEFAULT VALUES",
      "SELECT public.fn_eb_observation_ping('22222222-2222-4222-8222-222222222222')",
    ]) {
      await expect(database.sql(`SET ROLE anon; ${query}`)).rejects.toThrow();
    }
    await expect(
      database.sql(
        "SET ROLE authenticated; SELECT public.fn_eb_observation_ping('11111111-1111-4111-8111-111111111111')",
      ),
    ).rejects.toThrow();
    expect(
      await database.sql("SELECT count(*) FROM eb_observation.receipts"),
    ).toBe("1");
  });
  it("rejects early and expired activity, preserving the complete receipt", async () => {
    await database.sql(
      "UPDATE eb_observation.settings SET starts_at = now() + interval '1 hour'",
    );
    await expect(
      database.sql(
        "SET ROLE anon; SELECT public.fn_eb_observation_ping('11111111-1111-4111-8111-111111111111')",
      ),
    ).rejects.toThrow();
    await database.sql(
      "UPDATE eb_observation.settings SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour'",
    );
    await expect(
      database.sql(
        "SET ROLE anon; SELECT public.fn_eb_observation_ping('11111111-1111-4111-8111-111111111111')",
      ),
    ).rejects.toThrow();
    expect(
      await database.sql("SELECT count(*) FROM eb_observation.receipts"),
    ).toBe("1");
  });
});

it("refuses hosted observations before loading stdin without explicit opt-in", () => {
  const input = "sensitive-synthetic-profile";
  const result = spawnSync(
    "python3",
    [fileURLToPath(new URL("../probes/keep-alive.py", import.meta.url))],
    { input, encoding: "utf8", timeout: 10_000 },
  );
  expect(result.status).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("--allow-hosted-observation");
  expect(result.stderr).not.toContain(input);
});

it("passes offline network, deadline and observation-boundary controls", () => {
  const result = spawnSync(
    "python3",
    [
      fileURLToPath(
        new URL("./external-boundary-controls.py", import.meta.url),
      ),
    ],
    { encoding: "utf8", timeout: 15_000 },
  );
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stderr).toContain("Ran 10 tests");
});
