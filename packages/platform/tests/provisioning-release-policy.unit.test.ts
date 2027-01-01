import { expect, it } from "vitest";
import { migrationTransactionPreparation } from "@essential-budget/core/database-migration-sql";
import {
  createProvisioningReleasePolicy as policy,
  provisioningReleaseObservation as observation,
  requireProvisioningReleaseRecorded as recorded,
} from "../src/provisioning-release-policy.js";
import {
  provisioningReleaseApply,
  provisioningReleaseCommit,
  provisioningReleaseRead,
} from "../src/provisioning-release-sql.js";
import {
  credential,
  intent,
  migrationBuild,
  origin,
  record,
} from "./provisioning-migration-fixture.js";

const fingerprint = "f".repeat(64);
const build = () => ({
  buildId: intent.buildId,
  migrations: migrationBuild().manifest,
  fingerprint,
});
const url =
  "https://api.supabase.com/v1/projects/" +
  record.project.reference +
  "/database/query";
const headers = {
  Authorization: "Bearer " + credential.managementToken,
  Accept: "application/json",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

it("records this build's exact first row through the bridge, bound to the claimed original and full ledger", () => {
  const value = policy(build());
  expect(value.entry).toEqual({
    ordinal: 1,
    buildId: intent.buildId,
    migrationCount: 2,
    functionFingerprint: fingerprint,
  });
  const request = value.recordRequest(origin, record, credential);
  expect(request).toEqual({
    url,
    method: "POST",
    headers,
    body: expect.any(String),
  });
  expect(JSON.parse(request.body)).toEqual({
    query: provisioningReleaseApply,
    parameters: [provisioningReleaseCommit, expect.any(String)],
    read_only: false,
    disable_statement_timeout: false,
  });
  expect(JSON.parse(JSON.parse(request.body).parameters[1] as string)).toEqual({
    origin,
    ledger: migrationBuild().manifest.migrations.map((entry, index) => ({
      id: entry.id,
      ordinal: index + 1,
      scope: entry.scope,
      checksum: entry.sha256,
    })),
    release: {
      buildId: intent.buildId,
      migrationCount: 2,
      functionFingerprint: fingerprint,
    },
  });
  for (const part of [value, value.entry, request, request.headers])
    expect(Object.isFrozen(part)).toBe(true);
  // The lock and fixed session settings run before any guard reads the origin.
  expect(
    provisioningReleaseCommit.startsWith(migrationTransactionPreparation),
  ).toBe(true);
});

it("refuses an original or record naming another build, an unclaimed original and a bad credential", () => {
  const value = policy(build()),
    other = { ...intent, buildId: "b".repeat(64) };
  expect(() =>
    value.recordRequest(
      { ...origin, intent: other },
      { ...record, intent: other },
      credential,
    ),
  ).toThrow(/^duplicate_request_mismatch$/);
  expect(() =>
    value.recordRequest(
      { ...origin, intent: null, project: null },
      record,
      credential,
    ),
  ).toThrow(/^duplicate_request_mismatch$/);
  expect(() => value.recordRequest(origin, record, {})).toThrow();
});

it("reads one fixed read-only statement with no caller parameters", () => {
  const request = policy(build()).readRequest(
    record.project.reference,
    credential,
  );
  expect(request.url).toBe(url);
  expect(request.headers).toEqual(headers);
  expect(JSON.parse(request.body)).toEqual({
    query: provisioningReleaseRead,
    read_only: true,
    disable_statement_timeout: false,
  });
  for (const reference of ["ABCDEFGHIJKLMNOPQRST", "short", null, "../x"])
    expect(() => policy(build()).readRequest(reference, credential)).toThrow(
      /^invalid_input$/,
    );
});

it("is constructed only from a valid build", () => {
  for (const input of [
    { ...build(), buildId: "x" },
    { ...build(), fingerprint: "x" },
    { ...build(), migrations: null },
  ])
    expect(() => policy(input)).toThrow();
});

it("accepts only one recorded result row and reports a different ledger as recovery", () => {
  expect(recorded([{ recorded: true }])).toBeUndefined();
  expect(() => recorded([{ recorded: false }])).toThrow(/^recovery_required$/);
  for (const input of [
    null,
    [],
    [{ recorded: "true" }],
    [{ recorded: true, extra: 1 }],
    [{ recorded: true }, { recorded: true }],
  ])
    expect(() => recorded(input)).toThrow(/^capability_unavailable$/);
});

it("unwraps exactly one observation row and leaves its content to the classification", () => {
  const release = { anything: true };
  expect(observation([{ release }])).toBe(release);
  for (const input of [null, [], [{ other: 1 }], [{ release }, { release }]])
    expect(() => observation(input)).toThrow(/^capability_unavailable$/);
});
