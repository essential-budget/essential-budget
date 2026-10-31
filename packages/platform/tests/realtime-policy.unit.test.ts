import { expect, it } from "vitest";
import {
  realtimeSubscription,
  realtimeEndpoint,
  validateRealtimeSocketUrl,
  realtimeWireMessage,
  realtimeReconciliation,
  realtimeChangePayload,
} from "../src/realtime-policy.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const context = {
  connectionId: id,
  instanceId: id,
  userId: id,
  generation: 1,
  mode: "hosted" as const,
};
const configuration = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  userId: id,
};
const request = (kind: "personal" | "budget" | "instance", target = id) => ({
  scope: { kind, id: target },
  afterRevision: 0,
});
const url = `wss://${configuration.projectReference}.supabase.co/realtime/v1/websocket?apikey=${configuration.publishableKey}&vsn=1.0.0`;
it("keeps personal and instance subscriptions scoped while leaving budget authorization to the server", () => {
  for (const kind of ["personal", "instance", "budget"] as const)
    expect(realtimeSubscription(context, request(kind))).toEqual(request(kind));
  expect(realtimeSubscription(context, request("budget", other))).toEqual(
    request("budget", other),
  );
  for (const kind of ["personal", "instance"] as const)
    expect(() => realtimeSubscription(context, request(kind, other))).toThrow(
      "denied",
    );
  expect(() =>
    realtimeSubscription({ ...context, mode: "local" }, request("budget")),
  ).toThrow("capability_unavailable");
  expect(() =>
    realtimeSubscription(context, { ...request("budget"), afterRevision: -1 }),
  ).toThrow();
});
it("permits only the canonical WebSocket destination with public query parameters", () => {
  expect(realtimeEndpoint(configuration)).toBe(
    `wss://${configuration.projectReference}.supabase.co/realtime/v1`,
  );
  expect(validateRealtimeSocketUrl(url, configuration)).toBe(url);
  for (const value of [
    null,
    "x".repeat(2049),
    "not-url",
    url.replace("wss:", "ws:"),
    url.replace("wss://", "wss://user@"),
    url.replace("wss://", "wss://:password@"),
    url + "#fragment",
    url.replace("/websocket", "/other"),
    url.replace(configuration.publishableKey, "sb_publishable_wrong"),
    url.replace("1.0.0", "2.0.0"),
    url + "&apikey=" + configuration.publishableKey,
    url + "&access_token=private",
  ])
    expect(() => validateRealtimeSocketUrl(value, configuration)).toThrow(
      "invalid_input",
    );
});
it("bounds and validates JSON protocol frames before passing them to the SDK", () => {
  const message = {
    topic: "realtime:eb:v1:personal:" + id,
    event: "phx_reply",
    payload: { status: "ok", response: {} },
    ref: "1",
    join_ref: "1",
  };
  expect(realtimeWireMessage(JSON.stringify(message))).toEqual(message);
  expect(
    realtimeWireMessage(
      JSON.stringify({ ...message, ref: null, join_ref: null }),
    ),
  ).toMatchObject({ ref: null, join_ref: null });
  for (const value of [
    new Uint8Array(),
    "x".repeat(262145),
    "{",
    JSON.stringify({ ...message, extra: true }),
    JSON.stringify({ ...message, payload: null }),
  ])
    expect(realtimeWireMessage(value)).toBeNull();
});

it("validates explicit reconciliation controls and ignores other scopes", () => {
  const scope = { kind: "personal" as const, id };
  const control = { protocolVersion: 1, scope, reason: "queue-overflow" };
  expect(realtimeReconciliation(control, scope)).toBe("queue-overflow");
  expect(
    realtimeReconciliation(control, { ...scope, kind: "budget" }),
  ).toBeNull();
  expect(realtimeReconciliation(control, { ...scope, id: other })).toBeNull();
  expect(
    realtimeReconciliation({ ...control, protocolVersion: 2 }, scope),
  ).toBe("unknown-protocol");
  expect(realtimeReconciliation(undefined, scope)).toBe("unknown-protocol");
});

it("accepts the managed delivery UUID without relaxing the core envelope", () => {
  const body = {
    protocolVersion: 1,
    scope: { kind: "personal", id },
    changes: [
      {
        entityKind: "budget",
        entityId: id,
        operation: "invalidate",
        entityVersion: 2,
        scopeRevision: 5,
        requestId: null,
      },
    ],
  };
  expect(realtimeChangePayload(body)).toEqual(body);
  expect(realtimeChangePayload({ ...body, id: other })).toEqual(body);
  expect(realtimeChangePayload({ ...body, id: "invalid" })).toBeNull();
  expect(
    realtimeChangePayload({ ...body, financialData: "unexpected" }),
  ).toBeNull();
  expect(realtimeChangePayload({ protocolVersion: 2 })).toBeNull();
  expect(realtimeChangePayload(null)).toBeNull();
  const scope = { kind: "personal" as const, id };
  expect(
    realtimeReconciliation(
      { id: other, protocolVersion: 1, scope, reason: "queue-overflow" },
      scope,
    ),
  ).toBe("queue-overflow");
});
