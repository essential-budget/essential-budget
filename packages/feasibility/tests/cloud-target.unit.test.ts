import { describe, expect, it } from "vitest";
import {
  assertDisposableCloudTarget,
  cloudRunLabel,
  matchingCloudResources,
} from "../src/cloud-target.js";

const token = "6a69b94d-4d19-4e9b-8600-6332a074762c";
const expected = {
  id: "123456789",
  token,
  project: "synthetic-project",
  zone: "us-central1-a",
};
const name = `eb-native-${token}`;
const project =
  "https://www.googleapis.com/compute/v1/projects/synthetic-project";
const zone = `${project}/zones/us-central1-a`;

describe("complete cloud resource observations", () => {
  const complete = { exitCode: 0, stdout: "[]", stderr: "" };

  it("accepts a complete empty listing and whitespace-only diagnostics", () => {
    expect(matchingCloudResources(complete, token)).toEqual([]);
    expect(
      matchingCloudResources({ ...complete, stderr: "\r\n " }, token),
    ).toEqual([]);
  });

  it("selects only the exact run and preserves complete resource identity", () => {
    const resource = observation();
    const input = {
      ...complete,
      stdout: JSON.stringify([{ name: name + "-foreign" }, resource]),
    };
    const before = structuredClone(input);
    expect(matchingCloudResources(input, token)).toEqual([resource]);
    expect(input).toEqual(before);
  });

  it.each([
    { ...complete, exitCode: 1 },
    {
      ...complete,
      stderr:
        "WARNING: Some requests did not succeed.\nRequired 'compute.instances.list' permission.\n",
    },
    { ...complete, stderr: "An unfamiliar diagnostic" },
    {
      ...complete,
      stderr: "WARNING: Partial result",
      stdout: JSON.stringify([observation()]),
    },
    { ...complete, stdout: "" },
    { ...complete, stdout: "[" },
    { ...complete, stdout: "null" },
    { ...complete, stdout: '{"items":[],"warning":"partial"}' },
    { ...complete, stdout: '[{"name":""}]' },
    { ...complete, stdout: "[{}]" },
    { ...complete, stdout: "[null]" },
    { ...complete, exitCode: "0" },
    { ...complete, stderr: null },
    { exitCode: 0, stdout: "[]" },
    null,
  ])("refuses incomplete or malformed command evidence %#", (input) => {
    expect(() => matchingCloudResources(input, token)).toThrow();
  });

  it("rejects invalid run identity before selecting resources", () => {
    expect(() => matchingCloudResources(complete, "foreign-run")).toThrow();
  });
});

function observation() {
  return {
    id: expected.id,
    name,
    selfLink: `${zone}/instances/${name}`,
    labels: { [cloudRunLabel]: token },
    deletionProtection: false,
    disks: [
      {
        boot: true,
        autoDelete: true,
        mode: "READ_WRITE",
        source: `${zone}/disks/${name}`,
      },
    ],
    networkInterfaces: [{ network: `${project}/global/networks/${name}` }],
    scheduling: {
      automaticRestart: false,
      instanceTerminationAction: "DELETE",
      maxRunDuration: { seconds: "7200" },
    },
  };
}

describe("disposable cloud VM identification", () => {
  it("accepts the exact owned VM without changing the observation", () => {
    const value = observation();
    const before = structuredClone(value);
    expect(() => assertDisposableCloudTarget(value, expected)).not.toThrow();
    expect(value).toEqual(before);
  });

  it("accepts an explicit empty service account list", () => {
    expect(() =>
      assertDisposableCloudTarget(
        { ...observation(), serviceAccounts: [] },
        expected,
      ),
    ).not.toThrow();
  });

  it.each([
    null,
    {},
    { ...observation(), id: "987654321" },
    { ...observation(), name: "existing-vm" },
    { ...observation(), selfLink: `${zone}/instances/existing-vm` },
    { ...observation(), labels: {} },
    { ...observation(), labels: { [cloudRunLabel]: "foreign-run" } },
    { ...observation(), deletionProtection: true },
    {
      ...observation(),
      serviceAccounts: [{ email: "synthetic@example.invalid" }],
    },
    { ...observation(), disks: [] },
    {
      ...observation(),
      disks: [...observation().disks, ...observation().disks],
    },
    { ...observation(), disks: [{ ...observation().disks[0], boot: false }] },
    {
      ...observation(),
      disks: [{ ...observation().disks[0], autoDelete: false }],
    },
    {
      ...observation(),
      disks: [
        { ...observation().disks[0], source: `${zone}/disks/existing-data` },
      ],
    },
    { ...observation(), networkInterfaces: [] },
    {
      ...observation(),
      networkInterfaces: [{ network: `${project}/global/networks/default` }],
    },
    {
      ...observation(),
      scheduling: { ...observation().scheduling, automaticRestart: true },
    },
    {
      ...observation(),
      scheduling: {
        ...observation().scheduling,
        instanceTerminationAction: "STOP",
      },
    },
    {
      ...observation(),
      scheduling: {
        ...observation().scheduling,
        maxRunDuration: { seconds: "86400" },
      },
    },
  ])("rejects an unsafe or foreign observation %#", (value) => {
    expect(() => assertDisposableCloudTarget(value, expected)).toThrow();
  });

  it.each([
    { ...expected, id: "existing-vm" },
    { ...expected, token: "not-a-run" },
    { ...expected, project: "--project=other" },
    { ...expected, zone: "../../other" },
  ])("rejects malformed expected identity %#", (value) => {
    expect(() => assertDisposableCloudTarget(observation(), value)).toThrow();
  });
});

const deadline = {
  startedAt: "2026-01-01T00:00:00.000Z",
  terminationTime: "2026-01-01T01:15:00Z",
};
function absoluteObservation() {
  return {
    ...observation(),
    scheduling: {
      automaticRestart: false,
      instanceTerminationAction: "DELETE",
      terminationTime: deadline.terminationTime,
    },
  };
}
describe("absolute owned workload deadlines", () => {
  it("accepts the exact bounded absolute deadline without changing inputs", () => {
    const value = absoluteObservation();
    const target = { ...expected, deadline };
    const before = structuredClone({ value, target });
    expect(() => assertDisposableCloudTarget(value, target)).not.toThrow();
    expect({ value, target }).toEqual(before);
  });
  it("accepts equivalent UTC offsets and a shorter rounded deadline", () => {
    expect(() =>
      assertDisposableCloudTarget(absoluteObservation(), {
        ...expected,
        deadline: {
          ...deadline,
          startedAt: "2026-01-01T00:00:00.750+00:00",
          terminationTime: "2026-01-01T01:15:00+00:00",
        },
      }),
    ).not.toThrow();
  });
  it.each([
    undefined,
    { ...deadline, startedAt: "2026-01-01T01:15:00Z" },
    { ...deadline, startedAt: "2026-01-01T02:00:00Z" },
    { ...deadline, startedAt: "2025-12-31T23:59:59Z" },
    { ...deadline, terminationTime: "2026-01-01T01:14:59Z" },
    { ...deadline, startedAt: "invalid" },
    { ...deadline, terminationTime: "invalid" },
    { ...deadline, terminationTime: "2026-02-30T01:15:00Z" },
  ])(
    "refuses absent, mismatched, malformed or unbounded expected deadlines %#",
    (value) => {
      expect(() =>
        assertDisposableCloudTarget(absoluteObservation(), {
          ...expected,
          deadline: value,
        }),
      ).toThrow();
    },
  );
  it.each([
    { automaticRestart: false, instanceTerminationAction: "DELETE" },
    {
      ...absoluteObservation().scheduling,
      terminationTime: "2026-01-01T01:15:01Z",
    },
    { ...absoluteObservation().scheduling, terminationTime: "invalid" },
    {
      ...absoluteObservation().scheduling,
      maxRunDuration: { seconds: "7200" },
    },
    { ...absoluteObservation().scheduling, automaticRestart: true },
    { ...absoluteObservation().scheduling, instanceTerminationAction: "STOP" },
    observation().scheduling,
  ])(
    "refuses missing, changed or competing observed schedules %#",
    (scheduling) => {
      expect(() =>
        assertDisposableCloudTarget(
          { ...observation(), scheduling },
          { ...expected, deadline },
        ),
      ).toThrow();
    },
  );
  it("refuses absent or competing deadlines in the legacy duration mode", () => {
    for (const scheduling of [
      { automaticRestart: false, instanceTerminationAction: "DELETE" },
      {
        ...observation().scheduling,
        terminationTime: deadline.terminationTime,
      },
    ]) {
      expect(() =>
        assertDisposableCloudTarget({ ...observation(), scheduling }, expected),
      ).toThrow();
    }
  });
  it("still refuses foreign identity under an exact absolute schedule", () => {
    expect(() =>
      assertDisposableCloudTarget(
        { ...absoluteObservation(), id: "987654321" },
        { ...expected, deadline },
      ),
    ).toThrow(/identity mismatch/);
  });
});
