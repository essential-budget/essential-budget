import { describe, expect, it } from "vitest";
import {
  assertDisposableHostedProject,
  assertFreeOrganization,
  assertHostedProjectAbsent,
  assertHostedServicesHealthy,
  type HostedTarget,
} from "../src/hosted-target.js";

const target: HostedTarget = {
  runToken: "88426625-8371-4ca6-8b02-7408c24d67ee",
  projectId: "disposable-project-id",
  projectRef: "abcdefghijklmnopqrst",
  seedProjectRef: "tsrqponmlkjihgfedcba",
  organizationSlug: "synthetic-test-organization",
};
const project = {
  id: target.projectId,
  ref: target.projectRef,
  name: `eb-probe-${target.runToken}`,
  organization_slug: target.organizationSlug,
};

describe("disposable hosted project identity", () => {
  it("accepts only the positively identified created project", () => {
    expect(() => assertDisposableHostedProject(project, target)).not.toThrow();
    expect(() =>
      assertDisposableHostedProject(
        { ...project, status: "ACTIVE_HEALTHY" },
        target,
      ),
    ).not.toThrow();
  });

  it.each([
    ["id", "another-id"],
    ["ref", target.seedProjectRef],
    ["organization_slug", "another-organization"],
    ["name", "an-existing-project"],
  ])("rejects foreign %s", (key, value) => {
    expect(() =>
      assertDisposableHostedProject({ ...project, [key]: value }, target),
    ).toThrow("identity mismatch");
  });

  it("rejects even a renamed seed project", () => {
    expect(() =>
      assertDisposableHostedProject(
        { ...project, ref: target.seedProjectRef },
        { ...target, projectRef: target.seedProjectRef },
      ),
    ).toThrow("identity mismatch");
  });

  it.each(
    [null, {}, [], { ...project, ref: "../projects" }].map((observation) => ({
      observation,
    })),
  )("rejects malformed observations", ({ observation }) => {
    expect(() => assertDisposableHostedProject(observation, target)).toThrow();
  });

  it.each([
    { ...target, runToken: "not-a-uuid" },
    { ...target, projectId: "" },
    { ...target, projectRef: "https://example.invalid" },
    { ...target, seedProjectRef: "" },
    { ...target, organizationSlug: "../organization" },
    { ...target, unknown: true },
  ])("rejects malformed expected identity", (expected) => {
    expect(() => assertDisposableHostedProject(project, expected)).toThrow();
  });
});

describe("authoritative project absence", () => {
  const listing = {
    projects: [{ ref: target.seedProjectRef }],
    pagination: { offset: 0, count: 1, limit: 100 },
  };

  it("accepts a complete list without the disposable project", () => {
    expect(() =>
      assertHostedProjectAbsent(listing, target.projectRef),
    ).not.toThrow();
    expect(() =>
      assertHostedProjectAbsent(
        { projects: [], pagination: { offset: 0, count: 0, limit: 100 } },
        target.projectRef,
      ),
    ).not.toThrow();
  });

  it.each([
    { ...listing, pagination: { offset: 1, count: 1, limit: 100 } },
    { ...listing, pagination: { offset: 0, count: 2, limit: 100 } },
    {
      projects: [{ ref: target.seedProjectRef }, { ref: target.projectRef }],
      pagination: { offset: 0, count: 2, limit: 1 },
    },
    {
      projects: [
        { ref: target.seedProjectRef },
        { ref: target.seedProjectRef },
      ],
      pagination: { offset: 0, count: 2, limit: 100 },
    },
    { ...listing, projects: [{ ref: target.projectRef }] },
  ])(
    "rejects partial, duplicate, or still-present observations",
    (observation) => {
      expect(() =>
        assertHostedProjectAbsent(observation, target.projectRef),
      ).toThrow("absence is not established");
    },
  );

  it.each([
    null,
    { status: 403 },
    {},
    { projects: [], pagination: { offset: 0, count: 0, limit: 0 } },
  ])("rejects malformed or denied reads", (observation) => {
    expect(() =>
      assertHostedProjectAbsent(observation, target.projectRef),
    ).toThrow();
  });

  it("validates the target reference", () => {
    expect(() => assertHostedProjectAbsent(listing, "../foreign")).toThrow();
  });
});

describe("free organization requirement", () => {
  it("accepts an explicit free plan", () => {
    expect(() => assertFreeOrganization({ plan: "free" })).not.toThrow();
  });

  it.each([null, {}, { plan: null }, { plan: "pro" }, { plan: "unknown" }])(
    "rejects paid, absent, and unknown plans",
    (observation) => {
      expect(() => assertFreeOrganization(observation)).toThrow();
    },
  );
});

describe("individual service readiness", () => {
  const services = ["auth", "db", "rest", "realtime"].map((name) => ({
    name,
    status: "ACTIVE_HEALTHY",
  }));
  it("requires all four healthy services", () => {
    expect(() => assertHostedServicesHealthy(services)).not.toThrow();
  });
  it.each(
    [
      [],
      services.slice(0, 3),
      [...services.slice(0, 3), { name: "realtime", status: "COMING_UP" }],
      [...services.slice(0, 3), { name: "auth", status: "ACTIVE_HEALTHY" }],
      [...services.slice(0, 3), { name: "unknown", status: "ACTIVE_HEALTHY" }],
    ].map((observation) => ({ observation })),
  )(
    "rejects incomplete, unhealthy, duplicated, or unfamiliar services",
    ({ observation }) => {
      expect(() => assertHostedServicesHealthy(observation)).toThrow();
    },
  );
});
