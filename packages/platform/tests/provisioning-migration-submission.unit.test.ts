import { expect, it } from "vitest";
import {
  createProvisioningMigrationSubmission as create,
  requireProvisioningMigrationCommit as committed,
} from "../src/provisioning-migration-submission.js";
import {
  provisioningMigrationApply,
  provisioningMigrationGuard,
} from "../src/provisioning-migration-sql.js";
import {
  migrationBuild,
  origin,
  record,
  credential,
} from "./provisioning-migration-fixture.js";

it("captures checked build SQL and binds exact public origin data separately from commands", () => {
  const build = migrationBuild();
  const submission = create(build.manifest, build.sources, build.buildId);
  build.sources[build.manifest.migrations[0]!.file] =
    "DROP SCHEMA public CASCADE";
  build.manifest.migrations[0]!.sha256 = "b".repeat(64);
  const request = submission.request(origin, record, credential);
  expect(request.url).toBe(
    "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/database/query",
  );
  expect(request.method).toBe("POST");
  expect(request.headers.Authorization).toBe(
    "Bearer " + credential.managementToken,
  );
  const body = JSON.parse(request.body);
  expect(body.query).toBe(provisioningMigrationApply);
  expect(body.read_only).toBe(false);
  expect(body.disable_statement_timeout).toBe(false);
  expect(body.parameters).toHaveLength(2);
  expect(body.parameters[0]).toContain(provisioningMigrationGuard);
  expect(body.parameters[0]).toContain("CREATE TABLE public.migration_probe");
  expect(body.parameters[0]).not.toContain("DROP SCHEMA");
  expect(body.parameters[0]).not.toContain(origin.intent.groupName);
  expect(body.parameters[0].indexOf("pg_advisory_xact_lock")).toBeLessThan(
    body.parameters[0].indexOf("EB_PROVISIONING_ORIGIN_MISMATCH"),
  );
  expect(
    body.parameters[0].indexOf("EB_PROVISIONING_ORIGIN_MISMATCH"),
  ).toBeLessThan(
    body.parameters[0].indexOf("CREATE SCHEMA IF NOT EXISTS eb_private"),
  );
  expect(JSON.parse(body.parameters[1])).toEqual(origin);
  expect(Object.isFrozen(request)).toBe(true);
  expect(Object.isFrozen(request.headers)).toBe(true);
});
it("refuses changed or missing build sources and an invalid release fingerprint at construction", () => {
  const build = migrationBuild();
  expect(() => create(build.manifest, {}, build.buildId)).toThrow(
    "Missing migration source",
  );
  expect(() => create(build.manifest, build.sources, "untrusted")).toThrow();
  build.sources[build.manifest.migrations[0]!.file] += " -- changed";
  expect(() => create(build.manifest, build.sources, build.buildId)).toThrow(
    "checksum",
  );
});
it("requires the already claimed initial build before constructing a write", () => {
  const build = migrationBuild(),
    submission = create(build.manifest, build.sources, build.buildId);
  expect(() =>
    submission.request(
      { ...origin, intent: null, project: null },
      record,
      credential,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    create(build.manifest, build.sources, "b".repeat(64)).request(
      origin,
      record,
      credential,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    submission.request(origin, record, { managementToken: "" }),
  ).toThrow("invalid_input");
});
it.each([
  [],
  null,
  [{ committed: false }],
  [{ committed: true, extra: true }],
  [{ committed: true }, { committed: true }],
])("refuses ambiguous commit acknowledgments %#", (value) => {
  expect(() => committed(value)).toThrow("capability_unavailable");
});
it("accepts only the one committed acknowledgment", () => {
  expect(() => committed([{ committed: true }])).not.toThrow();
});
