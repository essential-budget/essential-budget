import { describe, expect, it } from "vitest";
import { DomainError } from "@essential-budget/core/primitives";
import {
  ownerManagementRead,
  ownerManagementServiceKey,
  requireOwnerManagementProject,
  ownerRecoveryConfiguration,
  ownerRecoveryEnvironment,
  requireOwnerManagementStatus,
  ownerRecoveryDatabaseRequest,
  ownerRecoveryDatabaseResult,
  ownerRecoveryFailure,
} from "../src/server/instance-owner-recovery-policy.js";

const projectReference = "a".repeat(20),
  managementToken = "sbp_fc_" + "m".repeat(48);
const credential = { projectReference, managementToken },
  secretKey = "sb_secret_" + "s".repeat(32);
const project = { ref: projectReference, status: "ACTIVE_HEALTHY" };
describe("owner recovery provider policy", () => {
  it("builds only fixed project and revealed-key GET requests with transient headers", () => {
    for (const [operation, suffix] of [
      ["project", ""],
      ["keys", "/api-keys?reveal=true"],
    ]) {
      const input = { ...credential },
        request = ownerManagementRead(input, operation);
      input.managementToken = "changed";
      expect(request).toEqual({
        url: `https://api.supabase.com/v1/projects/${projectReference}${suffix}`,
        method: "GET",
        headers: {
          Authorization: `Bearer ${managementToken}`,
          Accept: "application/json",
          "Cache-Control": "no-store",
        },
      });
      expect(Object.isFrozen(request)).toBe(true);
      expect(Object.isFrozen(request.headers)).toBe(true);
    }
  });
  it.each([
    [null, "project"],
    [{ ...credential, url: "https://other.example.test" }, "keys"],
    [
      { ...credential, projectReference: projectReference + "?other=true" },
      "keys",
    ],
    [{ ...credential, managementToken: "token\r\nInjected: value" }, "project"],
    [credential, "delete"],
    [credential, "project/../keys"],
    [credential, null],
  ])(
    "refuses a malformed credential or unrecognized operation %#",
    (value, operation) => {
      expect(() => ownerManagementRead(value, operation)).toThrowError(
        "invalid_input",
      );
    },
  );
  it("binds the canonical ref rather than deprecated ID and never returns provider metadata", () => {
    expect(
      requireOwnerManagementProject(
        {
          ...project,
          id: "deprecated-id",
          database: { host: "private.invalid" },
        },
        projectReference,
      ),
    ).toBeUndefined();
    expect(() => requireOwnerManagementProject(project, "bad")).toThrowError(
      "invalid_input",
    );
  });
  it.each([
    null,
    {},
    { id: projectReference, status: "ACTIVE_HEALTHY" },
    { ...project, ref: "b".repeat(20) },
    { ...project, status: "INACTIVE" },
    { ...project, status: "ACTIVE_UNHEALTHY" },
    { ...project, status: 1 },
  ])("refuses missing, foreign or unavailable project identity %#", (value) => {
    expect(() =>
      requireOwnerManagementProject(value, projectReference),
    ).toThrowError("capability_unavailable");
  });
  it("selects only actually revealed modern elevated material for later RPC authentication", () => {
    const values = [
      {
        name: "public",
        type: "publishable",
        api_key: "sb_publishable_" + "p".repeat(32),
      },
      { name: "legacy", type: "legacy", api_key: "synthetic-jwt" },
      {
        name: "server",
        type: "secret",
        api_key: secretKey,
        hash: "ignored",
        secret_jwt_template: { role: "service_role" },
      },
      {
        name: "another",
        type: "secret",
        api_key: "sb_secret_" + "t".repeat(32),
      },
    ];
    expect(ownerManagementServiceKey(values)).toBe(secretKey);
    expect(values[2]?.api_key).toBe(secretKey);
  });
  it.each(
    [
      [],
      [{ type: "publishable", api_key: secretKey }],
      [{ type: "legacy", api_key: secretKey }],
      [{ type: null, api_key: null }],
      [{}],
    ].map((value) => ({ value })),
  )(
    "does not infer elevated authority from absent or another key type %#",
    ({ value }) => {
      expect(() => ownerManagementServiceKey(value)).toThrowError("denied");
    },
  );
  it.each([
    undefined,
    null,
    "",
    "masked",
    "sb_secret_" + "s".repeat(19),
    "sb_secret_" + "s".repeat(503),
    secretKey + "\n",
    "sb_publishable_" + "p".repeat(32),
  ])("refuses a missing, masked or malformed revealed key %#", (api_key) => {
    expect(() =>
      ownerManagementServiceKey([{ type: "secret", api_key }]),
    ).toThrowError("denied");
  });
  it.each(
    [
      null,
      {},
      "keys",
      [null],
      [{ type: "future", api_key: secretKey }],
      [{ type: "secret", api_key: 1 }],
    ].map((value) => ({ value })),
  )("rejects malformed provider key replies %# without echo", ({ value }) => {
    const call = () => ownerManagementServiceKey(value);
    expect(call).toThrowError("capability_unavailable");
    try {
      call();
    } catch (error) {
      expect(JSON.stringify(error)).not.toContain(secretKey);
      expect(String(error)).not.toContain(managementToken);
    }
  });
});

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const config = {
  projectReference,
  publishableKey: "sb_publishable_" + "p".repeat(32),
  timeoutMs: 10000,
};
const target = {
  userId: id(1),
  userVersion: 2,
  membershipVersion: 1,
  email: "owner@example.test",
};
const lookup = {
  ...credential,
  command: "instance-owner-recovery.lookup",
  requestId: id(2),
  email: target.email,
};
const issue = {
  ...credential,
  command: "instance-owner-recovery.issue",
  requestId: id(3),
  instanceId: id(4),
  target,
  tokenDigest: "ab".repeat(32),
};
const read = { ...issue, command: "instance-owner-recovery.read" };
const lookupResult = {
  command: lookup.command,
  projectReference,
  requestId: lookup.requestId,
  instanceId: id(4),
  email: target.email,
  status: "found",
  target,
};
const receipt = {
  command: issue.command,
  projectReference,
  instanceId: issue.instanceId,
  requestId: issue.requestId,
  resetId: id(5),
  target,
  issuedAt: "2026-11-16T12:00:00.000Z",
  expiresAt: "2026-11-16T12:30:00.000Z",
  scopeRevision: 1,
};

describe("protected owner recovery service policy", () => {
  it("captures only public configuration with a bounded default deadline", () => {
    const input = { ...config };
    const parsed = ownerRecoveryConfiguration(input);
    input.projectReference = "changed";
    expect(parsed).toEqual(config);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(
      ownerRecoveryConfiguration({
        projectReference,
        publishableKey: config.publishableKey,
      }),
    ).toEqual(config);
    expect(
      ownerRecoveryConfiguration({ ...config, timeoutMs: 1 }).timeoutMs,
    ).toBe(1);
  });
  it.each([
    null,
    {},
    { ...config, secretKey },
    { ...config, projectReference: "bad" },
    { ...config, publishableKey: secretKey },
    { ...config, timeoutMs: 0 },
    { ...config, timeoutMs: 10001 },
    { ...config, timeoutMs: 1.5 },
  ])("refuses invalid configuration %#", (input) => {
    expect(() => ownerRecoveryConfiguration(input)).toThrowError(
      "invalid_input",
    );
  });
  it("reads public environment without requesting or retaining deployment secrets", () => {
    expect(
      ownerRecoveryEnvironment({
        url: `https://${projectReference}.supabase.co`,
        publishableKeys: JSON.stringify({
          default: config.publishableKey,
          another: "ignored",
        }),
      }),
    ).toEqual(config);
  });
  it.each([
    null,
    {},
    { url: "https://other.invalid", publishableKeys: "{}" },
    { url: `https://${projectReference}.supabase.co/`, publishableKeys: "{}" },
    {
      url: `https://${projectReference}.supabase.co`,
      publishableKeys: "invalid",
    },
    { url: `https://${projectReference}.supabase.co`, publishableKeys: "{}" },
    {
      url: `https://${projectReference}.supabase.co`,
      publishableKeys: JSON.stringify({ default: secretKey }),
    },
    {
      url: `https://${projectReference}.supabase.co`,
      publishableKeys: JSON.stringify({ default: config.publishableKey }),
      secretKeys: "private",
    },
  ])("sanitizes invalid environment %#", (input) => {
    expect(() => ownerRecoveryEnvironment(input)).toThrowError(
      "capability_unavailable",
    );
  });
  it.each([
    [200, undefined],
    [401, "denied"],
    [403, "denied"],
    [429, "retry_later"],
    [500, "retry_later"],
    [599, "retry_later"],
    [600, "capability_unavailable"],
    [499, "capability_unavailable"],
    [500.5, "capability_unavailable"],
    [null, "capability_unavailable"],
    ["200", "capability_unavailable"],
  ] as const)(
    "maps Management status %s without private diagnostics",
    (status, code) => {
      if (code === undefined)
        expect(requireOwnerManagementStatus(status)).toBeUndefined();
      else
        expect(() => requireOwnerManagementStatus(status)).toThrowError(code);
    },
  );
  it("constructs only exact lookup, issuance and original-read RPC input", () => {
    for (const input of [lookup, issue, read]) {
      const result = ownerRecoveryDatabaseRequest(input, projectReference);
      expect(result.operation).toBe(input.command.split(".")[1]);
      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.request)).toBe(true);
      expect(JSON.stringify(result)).not.toContain(managementToken);
      expect(JSON.stringify(result)).not.toContain("managementToken");
      expect(result.request.command).toBe(
        input === lookup ? lookup.command : issue.command,
      );
    }
    const expected = {
      command: lookup.command,
      projectReference,
      requestId: lookup.requestId,
      email: lookup.email,
    };
    expect(
      ownerRecoveryDatabaseRequest(lookup, projectReference).request,
    ).toEqual(expected);
    expect(() =>
      ownerRecoveryDatabaseRequest(issue, "b".repeat(20)),
    ).toThrowError("invalid_input");
  });
  it("returns immutable correlated lookup and historical receipts, with read-only absence", () => {
    expect(
      ownerRecoveryDatabaseResult(lookup, lookupResult, projectReference),
    ).toEqual(lookupResult);
    for (const input of [issue, read]) {
      const result = ownerRecoveryDatabaseResult(
        input,
        receipt,
        projectReference,
      );
      expect(result).toEqual(receipt);
      expect(Object.isFrozen(result)).toBe(true);
    }
    expect(
      ownerRecoveryDatabaseResult(read, null, projectReference),
    ).toBeNull();
  });
  it.each([
    [lookup, null, "retry_later"],
    [lookup, { ...lookupResult, requestId: id(99) }, "retry_later"],
    [lookup, { ...lookupResult, managementToken }, "retry_later"],
    [issue, null, "transport_outcome_unknown"],
    [issue, { ...receipt, requestId: id(99) }, "transport_outcome_unknown"],
    [issue, { ...receipt, secretKey }, "transport_outcome_unknown"],
    [read, {}, "retry_later"],
    [read, { ...receipt, instanceId: id(99) }, "retry_later"],
  ] as const)(
    "refuses malformed or uncorrelated database result %#",
    (input, value, code) => {
      expect(() =>
        ownerRecoveryDatabaseResult(input, value, projectReference),
      ).toThrowError(code);
    },
  );
  it("rejects invalid original input before interpreting a result", () => {
    expect(() =>
      ownerRecoveryDatabaseResult(null, receipt, projectReference),
    ).toThrowError("invalid_input");
  });
  it("sanitizes unknown or forged effect exceptions while preserving recognized domain errors", () => {
    expect(ownerRecoveryFailure(new DomainError("denied"))).toMatchObject({
      status: 403,
      body: { code: "denied" },
    });
    for (const error of [
      new Error(managementToken),
      Object.assign(new DomainError("denied"), { code: managementToken }),
    ]) {
      const failure = ownerRecoveryFailure(error);
      expect(failure).toMatchObject({
        status: 503,
        body: { code: "transport_outcome_unknown" },
      });
      expect(JSON.stringify(failure)).not.toContain(managementToken);
    }
  });
});
