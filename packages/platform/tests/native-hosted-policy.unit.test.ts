import { describe, expect, it } from "vitest";
import {
  encodeNativeHostedRequest,
  decodeNativeHostedReply,
} from "../src/native-hosted-policy.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const configuration = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  userId: id,
};
const origin = `https://${configuration.projectReference}.supabase.co`;
const accessToken =
  "e30." +
  Buffer.from(
    JSON.stringify({
      sub: id,
      session_id: other,
      role: "authenticated",
      iss: origin + "/auth/v1",
      aud: "authenticated",
    }),
  ).toString("base64url") +
  ".synthetic";
const input = {
  callId: id,
  configuration,
  accessToken,
  url: origin + "/rest/v1/rpc/fn_session_bootstrap",
  body: "{}",
};
const reply = {
  protocolVersion: 1,
  callId: id,
  status: 200,
  contentType: "application/json",
  bodyBase64: "e30=",
};
const maximum = 8 * 1024 * 1024;

describe("native hosted byte protocol", () => {
  it("retains exact UTF-8 and bounded base64 expansion without large argument lists", () => {
    for (const body of ["", "{}", "árbol\n\u0000", "x".repeat(maximum)]) {
      const encoded: { bodyBase64: string } = JSON.parse(
        encodeNativeHostedRequest({ ...input, body }),
      );
      expect(Buffer.from(encoded.bodyBase64, "base64").toString("utf8")).toBe(
        body,
      );
    }
    expect(() =>
      encodeNativeHostedRequest({ ...input, body: "x".repeat(maximum + 1) }),
    ).toThrow(expect.objectContaining({ code: "invalid_input" }));
    expect(() =>
      encodeNativeHostedRequest({
        ...input,
        body: "é".repeat(maximum / 2 + 1),
      }),
    ).toThrow(expect.objectContaining({ code: "invalid_input" }));
  });
  it("validates envelope identity and credentials before invocation", () => {
    for (const value of [
      null,
      { ...input, callId: "invalid" },
      { ...input, extra: true },
      { ...input, body: null },
      { ...input, url: "x".repeat(257) },
    ])
      expect(() => encodeNativeHostedRequest(value)).toThrow(
        expect.objectContaining({ code: "invalid_input" }),
      );
    expect(() =>
      encodeNativeHostedRequest({
        ...input,
        configuration: { ...configuration, userId: "invalid" },
      }),
    ).toThrow(expect.objectContaining({ code: "invalid_input" }));
    expect(() =>
      encodeNativeHostedRequest({ ...input, accessToken: "invalid" }),
    ).toThrow(expect.objectContaining({ code: "unauthenticated" }));
  });
  it("decodes exact bytes and empty replies with correlated portable metadata", () => {
    expect(decodeNativeHostedReply(JSON.stringify(reply), id)).toEqual({
      status: 200,
      contentType: "application/json",
      body: new Uint8Array([123, 125]),
    });
    expect(
      decodeNativeHostedReply(
        JSON.stringify({
          ...reply,
          status: 204,
          contentType: null,
          bodyBase64: "",
        }),
        id,
      ).body,
    ).toEqual(new Uint8Array());
    const body = Buffer.alloc(maximum, 255).toString("base64");
    expect(
      decodeNativeHostedReply(
        JSON.stringify({
          ...reply,
          status: 599,
          contentType: "x".repeat(512),
          bodyBase64: body,
        }),
        id,
      ).body.byteLength,
    ).toBe(maximum);
  });
  it("refuses malformed, oversized, noncanonical and incorrectly correlated replies as uncertainty", () => {
    for (const value of [
      reply,
      "{",
      "null",
      "x".repeat(12 * 1024 * 1024 + 1),
      ...[
        { ...reply, protocolVersion: 2 },
        { ...reply, callId: other },
        { ...reply, status: 199 },
        { ...reply, status: 600 },
        { ...reply, status: 200.5 },
        { ...reply, contentType: "x".repeat(513) },
        { ...reply, extra: "private" },
        ...[
          "!",
          "e30",
          "e31=",
          "e30=\n",
          Buffer.alloc(maximum + 1).toString("base64"),
        ].map((bodyBase64) => ({ ...reply, bodyBase64 })),
      ].map((value) => JSON.stringify(value)),
    ])
      expect(() => decodeNativeHostedReply(value, id)).toThrow(
        "Invalid native HTTP response",
      );
    const raw = JSON.stringify(reply);
    expect(
      decodeNativeHostedReply(
        raw + " ".repeat(12 * 1024 * 1024 - raw.length),
        id,
      ).status,
    ).toBe(200);
  });
});
