import { describe, expect, it } from "vitest";
import {
  hostedCapacityUrl,
  requireHostedDatabaseCapacity,
} from "../src/server/hosted-capacity-policy.js";
import {
  capacityDimensions,
  capacityFilesystem,
  capacityMetrics,
  capacityNow,
  capacityReference,
} from "./hosted-capacity-fixture.js";

const read = (value: unknown = capacityMetrics, now = capacityNow) =>
  requireHostedDatabaseCapacity(capacityReference, value, now);
const expected = {
  totalBytes: 1073741824,
  availableBytes: 805306368,
  sampledAt: capacityNow,
};

describe("current hosted database volume capacity", () => {
  it("uses one canonical own-project metrics destination", () => {
    expect(hostedCapacityUrl(capacityReference)).toBe(
      `https://${capacityReference}.supabase.co/customer/v1/privileged/metrics`,
    );
    expect(() => hostedCapacityUrl("untrusted.invalid")).toThrow(
      "invalid_input",
    );
  });
  it("reads the data volume, preserving exact integers and ignoring unrelated series", () => {
    expect(read()).toEqual(expected);
    expect(
      read(
        capacityMetrics
          .replaceAll("/data", "/")
          .split("\n")
          .filter((line) => line.startsWith("node_filesystem_"))
          .join("\n") +
          "\n" +
          capacityMetrics,
      ),
    ).toEqual(expected);
    expect(
      read(
        capacityMetrics.replaceAll(
          capacityFilesystem,
          `mountpoint="/data",fstype="ext4",device_error="",device="synthetic-volume",${capacityDimensions}`,
        ),
      ),
    ).toEqual(expected);
    expect(
      read(capacityMetrics.replaceAll("1.073741824e+09", "9007199254740991")),
    ).toEqual({ ...expected, totalBytes: Number.MAX_SAFE_INTEGER });
    expect(read(capacityMetrics.replace("8.05306368e+08", "+0.0"))).toEqual({
      ...expected,
      availableBytes: 0,
    });
  });
  it("accepts documented whitespace, label escapes, trailing commas and fresh sample timestamps", () => {
    const input = capacityMetrics
      .replaceAll(
        capacityFilesystem,
        `${capacityFilesystem},note="quote\\" slash\\\\ newline\\n",`,
      )
      .split("\n")
      .map((line) =>
        line.startsWith("node_") ? ` \t${line} ${capacityNow}\t ` : line,
      )
      .join("\n");
    expect(read(input)).toEqual(expected);
    expect(
      read(
        capacityMetrics.replace(
          String(capacityNow / 1000),
          String(capacityNow / 1000 - 120),
        ),
      ),
    ).toEqual({ ...expected, sampledAt: capacityNow - 120000 });
    expect(
      read(
        capacityMetrics.replace(
          String(capacityNow / 1000),
          String(capacityNow / 1000 + 10),
        ),
      ),
    ).toEqual({ ...expected, sampledAt: capacityNow + 10000 });
    expect(
      read(
        capacityMetrics.replace(
          String(capacityNow / 1000),
          `${capacityNow / 1000}.12345`,
        ),
      ),
    ).toEqual({ ...expected, sampledAt: capacityNow + 123 });
    expect(read(capacityMetrics.replace("8.05306368e+08", ".0"))).toEqual({
      ...expected,
      availableBytes: 0,
    });
  });
  it("rejects invalid input, unbounded responses, missing framing and invalid clocks", () => {
    for (const input of [
      null,
      {},
      12,
      "",
      "\n",
      capacityMetrics.trimEnd(),
      "x".repeat(2 * 1024 * 1024) + "\n",
    ])
      expect(() => read(input)).toThrow("invalid_input");
    for (const now of [0, -1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1])
      expect(() => read(capacityMetrics, now)).toThrow("invalid_input");
  });
  it("never substitutes the root volume, a replica or another project for database capacity", () => {
    for (const input of [
      capacityMetrics.replaceAll("/data", "/"),
      capacityMetrics.replaceAll(capacityReference, "b".repeat(20)),
      capacityMetrics.replace('service_type="db"', 'service_type="other"'),
      capacityMetrics.replace(
        'supabase_identifier="primary"',
        'supabase_identifier="replica"',
      ),
      capacityMetrics.replace('supabase_identifier="primary",', ""),
      capacityMetrics.replace(
        'supabase_identifier="primary"',
        'supabase_identifier=""',
      ),
      capacityMetrics +
        `node_time_seconds{${capacityDimensions}} ${capacityNow / 1000}\n`,
      capacityMetrics +
        `node_filesystem_avail_bytes{${capacityFilesystem}} 10\n`,
    ])
      expect(() => read(input)).toThrow("invalid_input");
  });
  it("requires each same-volume health reading without accepting missing or mismatched labels", () => {
    for (const name of [
      "avail_bytes",
      "size_bytes",
      "readonly",
      "device_error",
      "time_seconds",
    ]) {
      const metric =
        name === "time_seconds"
          ? "node_time_seconds"
          : "node_filesystem_" + name;
      expect(() =>
        read(
          capacityMetrics
            .split("\n")
            .filter((line) => !line.startsWith(metric + "{"))
            .join("\n"),
        ),
      ).toThrow("invalid_input");
    }
    for (const name of ["size_bytes", "readonly", "device_error"])
      expect(() =>
        read(
          capacityMetrics.replace(
            `node_filesystem_${name}{${capacityFilesystem}}`,
            `node_filesystem_${name}{${capacityFilesystem},extra="other"}`,
          ),
        ),
      ).toThrow("invalid_input");
    for (const name of ["readonly", "device_error"])
      expect(() =>
        read(
          capacityMetrics.replace(
            `node_filesystem_${name}{${capacityFilesystem}} 0`,
            `node_filesystem_${name}{${capacityFilesystem}} 1`,
          ),
        ),
      ).toThrow("invalid_input");
  });
  it("rejects malformed samples and labels without interpreting extra statements", () => {
    for (const line of [
      "node_time_seconds",
      "node_time_seconds 1800000000",
      "node_time_seconds{} 1800000000",
      `node_time_seconds{${capacityDimensions}} NaN`,
      `node_time_seconds{${capacityDimensions}} +Inf`,
      `node_time_seconds{${capacityDimensions}} 1 additional`,
      `node_time_seconds{${capacityDimensions}} 1 -12`,
      `node_time_seconds{${capacityDimensions},service_type="db"} 1`,
      `node_time_seconds{${capacityDimensions},broken} 1`,
      `node_time_seconds{${capacityDimensions},x="invalid\\r"} 1`,
      `node_time_seconds{${capacityDimensions},x="unclosed} 1`,
      `node_time_seconds{${capacityDimensions},${Array.from({ length: 33 }, (_, i) => `key${i}="value"`).join(",")}} 1`,
    ])
      expect(() => read(line + "\n")).toThrow("invalid_input");
  });
  it("rejects unsafe, negative, fractional, zero-size and inconsistent byte quantities", () => {
    for (const value of [
      "-1",
      "0.1",
      "9007199254740992",
      "1e309",
      "1.073741825e+09",
    ])
      expect(() =>
        read(capacityMetrics.replace("8.05306368e+08", value)),
      ).toThrow("invalid_input");
    for (const value of ["-1", "0", "9007199254740992", "1e309"])
      expect(() =>
        read(capacityMetrics.replace("1.073741824e+09", value)),
      ).toThrow("invalid_input");
  });
  it("rejects stale, future and invalid embedded observation times", () => {
    for (const stamp of [
      "0",
      "-1",
      "1e309",
      String(capacityNow / 1000 - 120.001),
      String(capacityNow / 1000 + 10.001),
    ])
      expect(() =>
        read(capacityMetrics.replace(String(capacityNow / 1000), stamp)),
      ).toThrow("invalid_input");
    for (const stamp of [
      0,
      capacityNow - 120001,
      capacityNow + 10001,
      Number.MAX_SAFE_INTEGER + 1,
    ])
      expect(() =>
        read(
          capacityMetrics.replace("8.05306368e+08", `8.05306368e+08 ${stamp}`),
        ),
      ).toThrow("invalid_input");
  });
});
