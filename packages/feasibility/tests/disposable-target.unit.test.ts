import { describe, expect, it } from "vitest";
import {
  assertDisposableTarget,
  imageReference,
  runLabel,
} from "../src/disposable-target.js";

const token = "6a69b94d-4d19-4e9b-8600-6332a074762c";
const id = "a".repeat(64);
const expected = { id, token };
const Tmpfs = { "/var/lib/postgresql/data": "rw,noexec,nosuid,size=256m" };

function inspection() {
  return [
    {
      Id: id,
      Name: `/eb-feasibility-${token}`,
      Config: { Image: imageReference, Labels: { [runLabel]: token } },
      HostConfig: {
        Tmpfs,
        NetworkMode: "none",
        Privileged: false,
        PortBindings: {},
      },
      Mounts: [],
    },
  ];
}

describe("disposable target identification", () => {
  it("accepts only the owned isolated container without mutating its input", () => {
    const value = inspection();
    const before = structuredClone(value);
    expect(() => assertDisposableTarget(value, expected)).not.toThrow();
    expect(value).toEqual(before);
  });

  it("accepts Docker's null representation of absent port bindings", () => {
    const container = inspection()[0];
    expect(() =>
      assertDisposableTarget(
        [
          {
            ...container,
            HostConfig: {
              Tmpfs,
              NetworkMode: "none",
              Privileged: false,
              PortBindings: null,
            },
          },
        ],
        expected,
      ),
    ).not.toThrow();
  });

  it.each([
    null,
    [],
    [{}],
    [...inspection(), ...inspection()],
    [{ ...inspection()[0], Id: "b".repeat(64) }],
    [{ ...inspection()[0], Name: "/existing-data" }],
    [{ ...inspection()[0], Config: { Image: imageReference, Labels: {} } }],
    [
      {
        ...inspection()[0],
        Config: {
          Image: imageReference,
          Labels: { [runLabel]: "another-run" },
        },
      },
    ],
    [
      {
        ...inspection()[0],
        Config: { Image: "postgres:latest", Labels: { [runLabel]: token } },
      },
    ],
    [
      {
        ...inspection()[0],
        HostConfig: {
          Tmpfs,
          NetworkMode: "host",
          Privileged: false,
          PortBindings: {},
        },
      },
    ],
    [
      {
        ...inspection()[0],
        HostConfig: {
          Tmpfs,
          NetworkMode: "none",
          Privileged: true,
          PortBindings: {},
        },
      },
    ],
    [
      {
        ...inspection()[0],
        HostConfig: {
          Tmpfs,
          NetworkMode: "none",
          Privileged: false,
          PortBindings: { "5432/tcp": [] },
        },
      },
    ],
    [
      {
        ...inspection()[0],
        HostConfig: {
          NetworkMode: "none",
          Privileged: false,
          PortBindings: {},
          Tmpfs: {},
        },
      },
    ],
    [
      {
        ...inspection()[0],
        Mounts: [{ Type: "bind", Destination: "/var/lib/postgresql/data" }],
      },
    ],
    [
      {
        ...inspection()[0],
        Mounts: [{ Type: "volume", Destination: "/var/lib/postgresql/data" }],
      },
    ],
    [
      {
        ...inspection()[0],
        Mounts: [{ Type: "tmpfs", Destination: "/elsewhere" }],
      },
    ],
  ])("rejects unsafe or malformed observations %#", (value) => {
    expect(() => assertDisposableTarget(value, expected)).toThrow();
  });

  it.each([
    { id: "existing-container", token },
    { id, token: "not-a-uuid" },
    { id, token: `${token}'; SELECT 1; --` },
  ])("rejects malformed expected identity %#", (value) => {
    expect(() => assertDisposableTarget(inspection(), value)).toThrow();
  });
});
