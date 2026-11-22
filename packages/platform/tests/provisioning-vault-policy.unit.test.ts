import { expect, it } from "vitest";
import {
  createProvisioningVaultPolicy as create,
  requireProvisioningVaultPreflight as preflight,
  requireProvisioningVaultCommit as commit,
} from "../src/server/provisioning-vault-policy.js";
import {
  provisioningVaultPreflight,
  provisioningVaultApply,
  provisioningVaultCommit,
} from "../src/server/provisioning-vault-sql.js";
import {
  migrationBuild,
  intent,
  origin,
  record,
  credential,
} from "./provisioning-migration-fixture.js";
const keys = {
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
};
const build = () => ({
  buildId: intent.buildId,
  migrations: migrationBuild().manifest,
});
it("constructs a credential-free SQL logging preflight for the exact original", () => {
  const request = create(build()).preflightRequest(origin, record, credential);
  expect(request.url).toBe(
    "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/database/query",
  );
  expect(request.method).toBe("POST");
  expect(Object.isFrozen(request)).toBe(true);
  expect(Object.isFrozen(request.headers)).toBe(true);
  expect(request.headers.Authorization).toBe(
    "Bearer " + credential.managementToken,
  );
  expect(JSON.parse(request.body)).toEqual({
    query: provisioningVaultPreflight,
    parameters: [],
    read_only: true,
    disable_statement_timeout: false,
  });
  expect(request.body).not.toContain(keys.secretKey);
});
it("binds captured original, complete ordered ledger and keys as values without interpolating SQL", () => {
  const release = build(),
    policy = create(release),
    expected = structuredClone(release.migrations.migrations);
  release.buildId = "c".repeat(64);
  release.migrations.migrations[0]!.sha256 = "c".repeat(64);
  const request = policy.configureRequest(origin, record, keys, credential),
    body = JSON.parse(request.body) as {
      query: string;
      parameters: string[];
      read_only: boolean;
      disable_statement_timeout: boolean;
    };
  expect(body.query).toBe(provisioningVaultApply);
  expect(body.parameters[0]).toBe(provisioningVaultCommit);
  expect(body.parameters[0]).not.toContain(keys.secretKey);
  expect(body.parameters[0]).not.toContain(record.intent.groupName);
  expect(JSON.parse(body.parameters[1]!)).toEqual({
    origin,
    ledger: expected.map((entry, index) => ({
      id: entry.id,
      ordinal: index + 1,
      scope: entry.scope,
      checksum: entry.sha256,
    })),
    keys,
  });
  expect(body.read_only).toBe(false);
  expect(body.disable_statement_timeout).toBe(false);
});
it("refuses missing or malformed keys rather than turning a write into a preflight", () => {
  const policy = create(build());
  for (const input of [
    undefined,
    null,
    {},
    { ...keys, secretKey: "legacy" },
    { ...keys, publishableKey: keys.secretKey },
    { ...keys, extra: "private" },
  ])
    expect(() =>
      policy.configureRequest(origin, record, input, credential),
    ).toThrow("invalid_input");
});
it("refuses mismatched builds, unclaimed targets and invalid credentials before constructing SQL", () => {
  const policy = create(build());
  expect(() =>
    create({ ...build(), buildId: "c".repeat(64) }).configureRequest(
      origin,
      record,
      keys,
      credential,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    policy.preflightRequest(
      { ...origin, intent: null, project: null },
      record,
      credential,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    policy.configureRequest(origin, record, keys, {
      managementToken: "private-invalid",
    }),
  ).toThrow("invalid_input");
});
it("requires an exact positive logging preflight without diagnostic fields", () => {
  expect(preflight([{ logging_safe: true }])).toBeUndefined();
  for (const input of [
    null,
    [],
    [{}],
    [{ logging_safe: false }],
    [{ logging_safe: 1 }],
    [{ logging_safe: true, secret: keys.secretKey }],
    [{ logging_safe: true }, { logging_safe: true }],
  ])
    expect(() => preflight(input)).toThrow(/^capability_unavailable$/);
});
it("separates an exact configured commit from conflict or malformed replies", () => {
  expect(commit([{ configured: true }])).toBeUndefined();
  expect(() => commit([{ configured: false }])).toThrow("recovery_required");
  for (const input of [
    null,
    [],
    [{}],
    [{ configured: null }],
    [{ configured: true, secret: keys.secretKey }],
    [{ configured: true }, { configured: true }],
  ])
    expect(() => commit(input)).toThrow(/^capability_unavailable$/);
});
