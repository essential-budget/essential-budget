import { expect, it } from "vitest";
import {
  advanceProvisioningProjectDiscovery as advance,
  findProvisioningProjectCandidate as find,
} from "../src/hosted-provisioning-discovery.js";

const intent = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-organization",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-16T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const request = {
  organizationSlug: intent.organizationSlug,
  offset: 0,
  limit: 1,
};
const project = {
  ref: "a".repeat(20),
  name: "essential-budget-" + intent.runId,
  region: "us-east-1",
  is_branch: false,
  status: "COMING_UP",
};
const unrelated = { ...project, ref: "b".repeat(20), name: "Other project" };
const page = {
  projects: [project],
  pagination: { offset: 0, limit: 1, count: 1 },
};
const first = { ...page, pagination: { ...page.pagination, count: 2 } };
const second = {
  projects: [unrelated],
  pagination: { offset: 1, limit: 1, count: 2 },
};

it("discovers a complete paginated collection with independent immutable snapshots", () => {
  const input = structuredClone(first),
    partial = advance(null, request, input);
  expect(partial.nextOffset).toBe(1);
  expect(partial.totalCount).toBe(2);
  expect(Object.isFrozen(partial)).toBe(true);
  expect(Object.isFrozen(partial.projects)).toBe(true);
  expect(Object.isFrozen(partial.projects[0])).toBe(true);
  input.projects[0]!.name = "Changed";
  expect(partial.projects[0]!.name).toBe(project.name);
  const complete = advance(partial, { ...request, offset: 1 }, second);
  expect(complete).toEqual({
    organizationSlug: intent.organizationSlug,
    totalCount: 2,
    nextOffset: null,
    projects: [project, unrelated],
  });
  expect(partial.projects).toHaveLength(1);
  expect(find(intent, complete)).toEqual({
    status: "candidate",
    reference: project.ref,
  });
  expect(Object.isFrozen(find(intent, complete))).toBe(true);
  expect(() => find(intent, partial)).toThrow("invalid_input");
  expect(() => advance(complete, { ...request, offset: 2 }, second)).toThrow(
    "invalid_input",
  );
});
it("keeps absence uncertain and drops unrelated API fields", () => {
  const empty = advance(null, request, {
    projects: [],
    pagination: { ...page.pagination, count: 0 },
  });
  expect(find(intent, empty)).toEqual({ status: "not-observed" });
  const other = advance(null, request, { ...page, projects: [unrelated] });
  expect(find(intent, other)).toEqual({ status: "not-observed" });
  const stripped = advance(null, request, {
    ...page,
    response_key: "synthetic-secret",
    projects: [{ ...project, databases: [{ host: "private.example.test" }] }],
    pagination: { ...page.pagination, extra: "not-public" },
  });
  expect(stripped.projects).toEqual([project]);
  expect(JSON.stringify(stripped)).not.toMatch(
    /secret|host|databases|not-public/,
  );
});
it("rejects ambiguous names, foreign regions, branches and removed projects as usable candidates", () => {
  const ambiguous = advance(
    null,
    { ...request, limit: 2 },
    {
      projects: [project, { ...project, ref: unrelated.ref }],
      pagination: { offset: 0, limit: 2, count: 2 },
    },
  );
  expect(find(intent, ambiguous)).toEqual({ status: "ambiguous" });
  for (const patch of [
    { region: "eu-west-1" },
    { is_branch: true },
    { status: "REMOVED" },
  ]) {
    const discovery = advance(null, request, {
      ...page,
      projects: [{ ...project, ...patch }],
    });
    expect(find(intent, discovery)).toEqual({ status: "mismatch" });
  }
});
it.each([
  {},
  { ...request, offset: -1 },
  { ...request, limit: 0 },
  { ...request, limit: 101 },
  { ...request, organizationSlug: "../other" },
  { ...request, token: "synthetic-secret" },
  { ...request, offset: Number.MAX_SAFE_INTEGER + 1 },
])("validates discovery requests before consuming a response (%#)", (value) => {
  expect(() => advance(null, value, page)).toThrow("invalid_input");
});
it.each([
  {},
  { ...page, pagination: { ...page.pagination, count: -1 } },
  { ...page, pagination: { ...page.pagination, count: 0 } },
  { ...page, pagination: { ...page.pagination, offset: 1 } },
  { ...page, pagination: { ...page.pagination, limit: 2 } },
  { ...page, projects: [project, unrelated] },
  { ...page, projects: [] },
  { ...page, projects: [{ ...project, ref: "bad" }] },
  { ...page, projects: [{ ...project, status: "FUTURE_STATE" }] },
])(
  "rejects malformed, uncorrelated or stalled page responses (%#)",
  (value) => {
    expect(() => advance(null, request, value)).toThrow("invalid_input");
  },
);
it("refuses incomplete first pages, changed counts/organization and duplicate project refs", () => {
  expect(() => advance(null, { ...request, offset: 1 }, second)).toThrow(
    "invalid_input",
  );
  const partial = advance(null, request, first),
    next = { ...request, offset: 1 };
  expect(() => advance({ ...partial, nextOffset: 2 }, next, second)).toThrow(
    "invalid_input",
  );
  expect(() =>
    advance(partial, { ...next, organizationSlug: "foreign" }, second),
  ).toThrow("invalid_input");
  expect(() =>
    advance(partial, next, {
      ...second,
      pagination: { ...second.pagination, count: 3 },
    }),
  ).toThrow("invalid_input");
  expect(() =>
    advance(partial, next, { ...second, projects: [project] }),
  ).toThrow("invalid_input");
  expect(() => advance({ ...partial, projects: [] }, next, second)).toThrow(
    "invalid_input",
  );
  expect(() => advance({ ...partial, totalCount: -1 }, next, second)).toThrow(
    "invalid_input",
  );
});
it("requires complete internally consistent discovery from the intended organization", () => {
  const complete = advance(null, request, page);
  for (const value of [
    null,
    {},
    { ...complete, organizationSlug: "foreign" },
    { ...complete, totalCount: 2 },
    { ...complete, projects: [project, project], totalCount: 2 },
  ])
    expect(() => find(intent, value)).toThrow("invalid_input");
});

it("refuses impossible saved cursors even when the following page would repair them", () => {
  const complete = advance(null, request, page);
  const emptyNext = {
    projects: [],
    pagination: { offset: 1, limit: 1, count: 1 },
  };
  expect(() =>
    advance(
      { ...complete, nextOffset: 1 },
      { ...request, offset: 1 },
      emptyNext,
    ),
  ).toThrow("invalid_input");
  expect(() =>
    advance({ ...complete, nextOffset: 0, projects: [] }, request, page),
  ).toThrow("invalid_input");
});

it("traverses more projects than one maximum-size page without imposing a resource quota", () => {
  const projects = Array.from({ length: 201 }, (_, index) => ({
    ...unrelated,
    ref:
      "a".repeat(18) +
      String.fromCharCode(97 + Math.floor(index / 26), 97 + (index % 26)),
  }));
  const first = advance(
    null,
    { ...request, limit: 100 },
    {
      projects: projects.slice(0, 100),
      pagination: { offset: 0, limit: 100, count: 201 },
    },
  );
  const second = advance(
    first,
    { ...request, offset: 100, limit: 100 },
    {
      projects: projects.slice(100, 200),
      pagination: { offset: 100, limit: 100, count: 201 },
    },
  );
  const complete = advance(
    second,
    { ...request, offset: 200, limit: 100 },
    {
      projects: projects.slice(200),
      pagination: { offset: 200, limit: 100, count: 201 },
    },
  );
  expect(complete.projects).toHaveLength(201);
  expect(find(intent, complete)).toEqual({ status: "not-observed" });
});
