import { describe, expect, it } from "vitest";
import {
  assessRealtimeJoin,
  type RealtimeScenario,
} from "../src/realtime-reply.js";

const reply = {
  event: "phx_reply",
  ref: "1",
  topic: "realtime:eb-probe",
  payload: { status: "ok", response: {} },
};

describe("Realtime admission and denial evidence", () => {
  it.each<RealtimeScenario>([
    "private-owner",
    "public-owner",
    "private-anonymous",
  ])("accepts successful joins only for the private owner: %s", (scenario) => {
    expect(assessRealtimeJoin(reply, scenario)).toEqual({
      outcome: scenario === "private-owner" ? "passed" : "failed",
      code: "ok",
    });
  });

  it.each([
    ["public-owner", "PrivateOnly", "passed"],
    ["public-owner", "Unauthorized", "failed"],
    ["private-owner", "PrivateOnly", "failed"],
    ["private-owner", "Unauthorized", "failed"],
    ["private-anonymous", "PrivateOnly", "failed"],
    ["private-anonymous", "Unauthorized", "passed"],
    ["private-anonymous", "InvalidJWTToken", "passed"],
    ["private-anonymous", "MalformedJWT", "passed"],
    ["private-anonymous", "RlsPolicyError", "failed"],
    ["private-anonymous", "JwtSignatureError", "failed"],
    ["public-owner", "UnableToSetPolicies", "failed"],
    ["public-owner", "UnableToConnectToProject", "failed"],
    ["private-owner", "UnknownErrorOnChannel", "failed"],
    ["private-owner", "InitializingProjectConnection", "retry"],
    ["public-owner", "RealtimeRestarting", "retry"],
    ["private-anonymous", "MissingPartition", "retry"],
  ] as const)(
    "classifies %s / %s independently of message text",
    (scenario, code, outcome) => {
      expect(
        assessRealtimeJoin(
          {
            ...reply,
            payload: {
              status: "error",
              response: { reason: `${code}: fixture details` },
            },
          },
          scenario,
        ),
      ).toEqual({ outcome, code });
    },
  );

  it.each([{}, { reason: "unrecognized: PrivateOnly" }, { reason: "" }])(
    "fails closed without a recognized leading code",
    (response) => {
      expect(
        assessRealtimeJoin(
          { ...reply, payload: { status: "error", response } },
          "public-owner",
        ),
      ).toEqual({ outcome: "failed", code: "unrecognized" });
    },
  );

  it.each([
    null,
    {},
    { ...reply, event: "system" },
    { ...reply, ref: "2" },
    { ...reply, topic: "realtime:another-topic" },
    { ...reply, payload: { status: "unknown", response: {} } },
    { ...reply, payload: { status: "error", response: { reason: 1 } } },
  ])("rejects malformed or unrelated responses", (observation) => {
    expect(() => assessRealtimeJoin(observation, "private-owner")).toThrow();
  });
});
