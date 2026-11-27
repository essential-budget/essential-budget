import { expect, it } from "vitest";
import { migrationTransactionPreparation } from "@essential-budget/core/database-migration-sql";
import {
  provisioningUpgradeLeaseAcquireRequest as acquireRequest,
  provisioningUpgradeLeaseAcquired as acquired,
  provisioningUpgradeLeaseObserved as observed,
  provisioningUpgradeLeaseReadRequest as readRequest,
  provisioningUpgradeLeaseReleaseRequest as releaseRequest,
  provisioningUpgradeLeaseReleased as released,
  provisioningUpgradeLeaseRenewRequest as renewRequest,
  provisioningUpgradeLeaseRenewed as renewed,
} from "../src/provisioning-upgrade-lease-policy.js";
import {
  provisioningUpgradeLeaseAcquire,
  provisioningUpgradeLeaseApply,
  provisioningUpgradeLeaseRead,
  provisioningUpgradeLeaseRelease,
  provisioningUpgradeLeaseRenew,
} from "../src/provisioning-upgrade-lease-sql.js";
import { credential, record } from "./provisioning-migration-fixture.js";

const reference = record.project.reference;
const holder = "00000000-0000-4000-8000-000000000001";
const term = { holder, epoch: 3 };
const expiresAt = "2026-11-27T10:10:00.123456+00:00";
const url =
  "https://api.supabase.com/v1/projects/" + reference + "/database/query";
const headers = {
  Authorization: "Bearer " + credential.managementToken,
  Accept: "application/json",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const wrap = (lease: unknown) => [{ lease }];

it("sends each write as build-owned SQL through the bridge with only the holder and term as data", () => {
  for (const [request, commit, data] of [
    [
      acquireRequest(reference, holder, credential),
      provisioningUpgradeLeaseAcquire,
      { holder },
    ],
    [
      renewRequest(reference, term, credential),
      provisioningUpgradeLeaseRenew,
      term,
    ],
    [
      releaseRequest(reference, term, credential),
      provisioningUpgradeLeaseRelease,
      term,
    ],
  ] as const) {
    expect(request.url).toBe(url);
    expect(request.method).toBe("POST");
    expect(request.headers).toEqual(headers);
    expect(Object.isFrozen(request)).toBe(true);
    expect(JSON.parse(request.body)).toEqual({
      query: provisioningUpgradeLeaseApply,
      parameters: [commit, JSON.stringify(data)],
      read_only: false,
      disable_statement_timeout: false,
    });
    expect(commit.startsWith(migrationTransactionPreparation)).toBe(true);
  }
  expect(provisioningUpgradeLeaseAcquire).toContain(
    "eb_private.fn_acquire_upgrade_lease((request->>'holder')::uuid)",
  );
  expect(provisioningUpgradeLeaseRenew).toContain(
    "eb_private.fn_renew_upgrade_lease((request->>'holder')::uuid,(request->>'epoch')::bigint)",
  );
  expect(provisioningUpgradeLeaseRelease).toContain(
    "eb_private.fn_release_upgrade_lease((request->>'holder')::uuid,(request->>'epoch')::bigint)",
  );
});

it("reads one fixed read-only statement and refuses bad references, holders, terms and credentials", () => {
  const request = readRequest(reference, credential);
  expect(request.url).toBe(url);
  expect(JSON.parse(request.body)).toEqual({
    query: provisioningUpgradeLeaseRead,
    read_only: true,
    disable_statement_timeout: false,
  });
  for (const bad of ["ABCDEFGHIJKLMNOPQRST", "short", null, "../x"]) {
    expect(() => readRequest(bad, credential)).toThrow(/^invalid_input$/);
    expect(() => acquireRequest(bad, holder, credential)).toThrow(
      /^invalid_input$/,
    );
  }
  for (const bad of [
    "00000000-0000-1000-8000-000000000001",
    "not-a-uuid",
    null,
    7,
  ])
    expect(() => acquireRequest(reference, bad, credential)).toThrow(
      /^invalid_input$/,
    );
  for (const bad of [
    { holder, epoch: 0 },
    { holder, epoch: 1.5 },
    { holder, epoch: Number.MAX_SAFE_INTEGER + 1 },
    { holder: "not-a-uuid", epoch: 1 },
    { holder },
    { ...term, extra: true },
    null,
  ]) {
    expect(() => renewRequest(reference, bad, credential)).toThrow(
      /^invalid_input$/,
    );
    expect(() => releaseRequest(reference, bad, credential)).toThrow(
      /^invalid_input$/,
    );
  }
  expect(() => readRequest(reference, {})).toThrow(/^invalid_input$/);
  expect(() => acquireRequest(reference, holder, {})).toThrow(
    /^invalid_input$/,
  );
});

it("gives the caller its term on acquisition or replay, and only an expiry when busy", () => {
  for (const status of ["acquired", "held"] as const) {
    const value = acquired(wrap({ status, epoch: 4, expiresAt }), holder);
    expect(value).toEqual({
      status,
      lease: { holder, epoch: 4 },
      expiresAt,
    });
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.lease)).toBe(true);
  }
  expect(
    acquired(wrap({ status: "busy", epoch: 4, expiresAt }), holder),
  ).toEqual({ status: "busy", lease: null, expiresAt });
  for (const bad of [
    null,
    [],
    [{ lease: {} }, { lease: {} }],
    [
      { lease: { status: "acquired", epoch: 4, expiresAt } },
      { lease: { status: "acquired", epoch: 4, expiresAt } },
    ],
    [{ lease: {}, extra: 1 }],
    wrap({ status: "acquired", epoch: 0, expiresAt }),
    wrap({ status: "acquired", epoch: 4 }),
    wrap({ status: "acquired", epoch: 4, expiresAt: "tomorrow" }),
    wrap({ status: "acquired", epoch: 4, expiresAt, holder }),
    wrap({ status: "free", epoch: 4, expiresAt }),
  ])
    expect(() => acquired(bad, holder)).toThrow(/^capability_unavailable$/);
  expect(() =>
    acquired(wrap({ status: "acquired", epoch: 4, expiresAt }), "x"),
  ).toThrow(/^invalid_input$/);
});

it("keeps a renewed or released term, and refuses a reply naming an earlier or different term", () => {
  expect(
    renewed(wrap({ status: "renewed", epoch: 3, expiresAt }), term),
  ).toEqual({ status: "renewed", lease: term, expiresAt });
  for (const epoch of [3, 4])
    expect(renewed(wrap({ status: "lost", epoch }), term)).toEqual({
      status: "lost",
      lease: null,
      expiresAt: null,
    });
  expect(released(wrap({ status: "released", epoch: 3 }), term)).toEqual({
    status: "released",
  });
  for (const epoch of [3, 4])
    expect(released(wrap({ status: "lost", epoch }), term)).toEqual({
      status: "lost",
    });
  for (const bad of [
    wrap({ status: "renewed", epoch: 4, expiresAt }),
    wrap({ status: "lost", epoch: 2 }),
    wrap({ status: "renewed", epoch: 3 }),
    wrap({ status: "lost", epoch: 3, expiresAt }),
  ])
    expect(() => renewed(bad, term)).toThrow(/^capability_unavailable$/);
  for (const bad of [
    wrap({ status: "released", epoch: 4 }),
    wrap({ status: "lost", epoch: 2 }),
    wrap({ status: "renewed", epoch: 3 }),
  ])
    expect(() => released(bad, term)).toThrow(/^capability_unavailable$/);
  expect(() =>
    renewed(wrap({ status: "lost", epoch: 3 }), { holder, epoch: 0 }),
  ).toThrow(/^invalid_input$/);
  expect(() =>
    released(wrap({ status: "lost", epoch: 3 }), { holder, epoch: 0 }),
  ).toThrow(/^invalid_input$/);
});

it("observes a free, held or expired lease, and a group without the table as unavailable", () => {
  expect(observed(wrap({ exists: false, rows: null }))).toEqual({
    status: "unavailable",
    epoch: null,
    expiresAt: null,
  });
  expect(
    observed(
      wrap({
        exists: true,
        rows: [{ status: "free", epoch: 0, expiresAt: null }],
      }),
    ),
  ).toEqual({ status: "free", epoch: 0, expiresAt: null });
  for (const status of ["held", "expired"] as const) {
    const value = observed(
      wrap({ exists: true, rows: [{ status, epoch: 2, expiresAt }] }),
    );
    expect(value).toEqual({ status, epoch: 2, expiresAt });
    expect(Object.isFrozen(value)).toBe(true);
  }
  for (const bad of [
    wrap({ exists: true, rows: [] }),
    wrap({ exists: true, rows: null }),
    wrap({ exists: false, rows: [] }),
    wrap({
      exists: true,
      rows: [
        { status: "free", epoch: 0, expiresAt: null },
        { status: "free", epoch: 0, expiresAt: null },
      ],
    }),
    wrap({ exists: true, rows: [{ status: "free", epoch: 0, expiresAt }] }),
    wrap({
      exists: true,
      rows: [{ status: "held", epoch: 0, expiresAt }],
    }),
    wrap({
      exists: true,
      rows: [{ status: "held", epoch: 2, expiresAt: null }],
    }),
    wrap({
      exists: true,
      rows: [{ status: "held", epoch: 2, expiresAt, holder }],
    }),
  ])
    expect(() => observed(bad)).toThrow(/^capability_unavailable$/);
});
