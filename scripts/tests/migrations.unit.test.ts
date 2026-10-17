import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  migrationTransaction,
  selectMigrations,
  verifyMigration,
  type Migration,
} from "../policy/migrations.js";

const entry = (
  id: string,
  sql = "SELECT 1;",
  scope: "shared" | "hosted" = "shared",
): Migration => ({
  id,
  scope,
  file: `supabase/migrations/${id}.sql`,
  sha256: createHash("sha256").update(sql).digest("hex"),
});
const manifest = (migrations: Migration[]) => ({
  format: 1,
  postgresMajor: 17,
  migrations,
});

describe("build-owned migration selection and integrity", () => {
  it("selects shared files locally and both scopes online without mutating inputs", () => {
    const first = entry("0001_shared");
    const hosted = entry("0002_auth", "SELECT 2;", "hosted");
    const source = manifest([first, hosted]);
    const before = structuredClone(source);
    expect(selectMigrations(source, "local")).toEqual([first]);
    expect(selectMigrations(source, "hosted")).toEqual([first, hosted]);
    expect(source).toEqual(before);
    expect(() =>
      selectMigrations({ ...source, postgresMajor: 18 }, "local"),
    ).toThrow();
    expect(() => selectMigrations(manifest([hosted]), "local")).toThrow(
      "No shared",
    );
    expect(() => selectMigrations(manifest([first, first]), "local")).toThrow(
      "order",
    );
    expect(() =>
      selectMigrations(manifest([{ ...first, file: hosted.file }]), "local"),
    ).toThrow("identity");
    expect(() =>
      selectMigrations(
        manifest([{ ...first, file: "../outside.sql" }]),
        "local",
      ),
    ).toThrow();
  });

  it("refuses modified, absent, empty and binary SQL", () => {
    const first = entry("0001_shared");
    expect(() => verifyMigration(first, "SELECT 1;")).not.toThrow();
    expect(() => verifyMigration(first, "SELECT 2;")).toThrow("checksum");
    for (const sql of [" ", "SELECT 1;\0"])
      expect(() => verifyMigration(entry("0001_shared", sql), sql)).toThrow(
        "Invalid migration text",
      );
    expect(() => migrationTransaction(manifest([first]), "local", {})).toThrow(
      "Missing migration source",
    );
  });

  it("quotes nested build SQL and retains transaction, target, history and backup guards", () => {
    const sql = "SELECT '$migration$', 'value''quoted', E'back\\\\slash';";
    const first = entry("0001_shared", sql);
    const result = migrationTransaction(manifest([first]), "local", {
      [first.file]: sql,
    });
    expect(result.startsWith("BEGIN;\n")).toBe(true);
    expect(result.endsWith("COMMIT;\n")).toBe(true);
    expect(result).toContain("standard_conforming_strings = on");
    expect(result).toContain("pg_advisory_xact_lock");
    expect(result).toContain("EB_MIGRATION_BACKUP_REQUIRED");
    expect(result).toContain("EB_MIGRATION_TARGET_MISMATCH");
    expect(result).toContain("EB_MIGRATION_HISTORY_GAP");
    expect(result).toContain("EB_MIGRATION_UNKNOWN_HISTORY");
    expect(result).toContain("EB_MIGRATION_CHECKSUM_MISMATCH");
    expect(result).toContain("value''''''''quoted");
  });
});
