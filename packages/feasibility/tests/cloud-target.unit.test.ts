import { describe, expect, it } from "vitest";
import {
  assertDisposableCloudTarget,
  cloudRunLabel,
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
