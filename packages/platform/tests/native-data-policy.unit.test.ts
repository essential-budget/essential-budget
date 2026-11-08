import { describe, expect, it } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import {
  encodeNativeDataRequest,
  decodeNativeDataReply,
} from "../src/native-data-policy.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const connection = { connectionId: id, generation: 1, mode: "local" };
const session = { ...connection, instanceId: id, userId: id };
const common = { requestId: other, budgetId: id, expectedVersion: 1 };
const occurrence = {
  requestId: other,
  budgetId: id,
  flowId: id,
  scheduleId: id,
  position: 1,
  expectedFlowVersion: 1,
};
const envelope = (
  operation: string,
  request: unknown,
  context: unknown = session,
) => ({ protocolVersion: 1, callId: id, operation, context, request });
const flow = (text: string) =>
  envelope("flow.mutate", {
    ...common,
    command: "flow.update",
    flowId: id,
    patch: { bankDescription: text },
  });

describe("bounded native data wire contract", () => {
  it("encodes only the eight typed operations and existing financial commands", () => {
    const requests = [
      envelope("bootstrap", null, connection),
      envelope("budget.mutate", { ...common, command: "budget.delete" }),
      envelope("account.mutate", {
        ...common,
        command: "account.adjustBalance",
        accountId: id,
        input: { balance: 125 },
      }),
      envelope("category.mutate", {
        ...common,
        command: "category.update",
        categoryId: id,
        patch: { name: "Synthetic" },
      }),
      flow("Synthetic"),
      envelope("transaction.mutate", {
        ...occurrence,
        command: "transaction.delete",
        transactionId: id,
        expectedVersion: 1,
      }),
      envelope("occurrence.mutate", {
        ...occurrence,
        command: "occurrence.reset",
        expectedVersion: 1,
      }),
      envelope("resolution.mutate", {
        ...occurrence,
        command: "occurrence.skip",
      }),
    ];
    for (const request of requests)
      expect(JSON.parse(encodeNativeDataRequest(request))).toEqual(request);
  });

  it("rejects unknown selectors, claimed identity, wrong modes, versions and command families", () => {
    const valid = envelope("budget.mutate", {
      ...common,
      command: "budget.delete",
    });
    for (const input of [
      null,
      { ...valid, protocolVersion: 2 },
      { ...valid, callId: "invalid" },
      { ...valid, operation: "SELECT 1" },
      { ...valid, sql: "SELECT 1" },
      { ...valid, path: "../private" },
      { ...valid, context: { ...session, mode: "hosted" } },
      { ...valid, context: { ...session, generation: 0 } },
      { ...valid, context: { ...session, role: "owner" } },
      {
        ...valid,
        request: { ...common, command: "budget.delete", actorId: other },
      },
      { ...valid, operation: "account.mutate" },
      envelope("bootstrap", {}, connection),
      envelope("bootstrap", null, session),
    ])
      expect(() => encodeNativeDataRequest(input)).toThrow(
        expect.objectContaining(platformError("invalid_input")),
      );
  });

  it("bounds the actual encoded UTF-8 bytes without a financial resource quota", () => {
    const overhead = new TextEncoder().encode(
      encodeNativeDataRequest(flow("")),
    ).byteLength;
    const maximum = 8 * 1024 * 1024;
    expect(
      new TextEncoder().encode(
        encodeNativeDataRequest(flow("x".repeat(maximum - overhead))),
      ).byteLength,
    ).toBe(maximum);
    expect(() =>
      encodeNativeDataRequest(flow("x".repeat(maximum - overhead + 1))),
    ).toThrow(expect.objectContaining(platformError("invalid_input")));
    expect(() =>
      encodeNativeDataRequest(flow("é".repeat(maximum / 2))),
    ).toThrow(expect.objectContaining(platformError("invalid_input")));
  });

  it("requires strict correlated replies and exposes only portable error fields", () => {
    const success = {
      protocolVersion: 1,
      callId: id,
      status: "ok",
      value: { state: "ready" },
    };
    const failure = {
      protocolVersion: 1,
      callId: id,
      status: "error",
      error: platformError("recovery_required", other),
    };
    for (const reply of [success, failure])
      expect(decodeNativeDataReply(JSON.stringify(reply), id)).toEqual(reply);
    for (const input of [
      success,
      "{",
      JSON.stringify(null),
      JSON.stringify({ ...success, protocolVersion: 2 }),
      JSON.stringify({ ...success, callId: other }),
      JSON.stringify({ ...success, details: "private" }),
      JSON.stringify({ ...failure, callId: null }),
      JSON.stringify({
        ...failure,
        error: { ...failure.error, details: "private" },
      }),
    ])
      expect(() => decodeNativeDataReply(input, id)).toThrow(
        "Invalid native data response",
      );
  });

  it("bounds response bytes before parsing and retains the exact inclusive boundary", () => {
    const reply = { protocolVersion: 1, callId: id, status: "ok", value: "" };
    const overhead = JSON.stringify(reply).length;
    const value = "x".repeat(8 * 1024 * 1024 - overhead);
    expect(
      decodeNativeDataReply(JSON.stringify({ ...reply, value }), id).status,
    ).toBe("ok");
    expect(() =>
      decodeNativeDataReply(
        JSON.stringify({ ...reply, value: value + "x" }),
        id,
      ),
    ).toThrow("Invalid native data response");
  });
});
