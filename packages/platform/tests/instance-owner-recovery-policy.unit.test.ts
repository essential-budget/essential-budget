import { describe, expect, it } from "vitest";
import {
  ownerManagementRead,
  ownerManagementServiceKey,
  requireOwnerManagementProject,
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
