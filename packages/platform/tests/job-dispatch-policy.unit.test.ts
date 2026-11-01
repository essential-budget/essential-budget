import { describe, expect, it } from "vitest";
import { DomainError } from "@essential-budget/core/primitives";
import {
  jobDispatchDestination,
  jobDispatchRequest,
  dispatchShouldYield,
  dispatchSummarySchema,
  jobServiceFailure,
  requireJobServiceAuthorization,
} from "../src/server/job-dispatch-policy.js";
const reference = "a".repeat(20);
const id = "00000000-0000-4000-8000-000000000001";
const held = { jobId: id, claimToken: id, claimFence: 1 };
describe("bounded job dispatch policy", () => {
  it("keeps direct service-key calls and a strictly paired scheduler credential", () => {
    const configuration = {
      publishableKey: "sb_publishable_" + "p".repeat(32),
      secretKey: "sb_secret_" + "s".repeat(32),
    };
    expect(
      requireJobServiceAuthorization(
        configuration.secretKey,
        null,
        configuration,
      ),
    ).toBeUndefined();
    expect(
      requireJobServiceAuthorization(
        configuration.publishableKey,
        "Basic " + btoa("eb-job-dispatch:" + configuration.secretKey),
        configuration,
      ),
    ).toBeUndefined();
    for (const [key, authorization] of [
      [null, null],
      [null, "Bearer " + configuration.secretKey],
      ["wrong", "Bearer " + configuration.secretKey],
      [configuration.publishableKey, null],
      [configuration.publishableKey, "Basic " + configuration.secretKey],
      [configuration.publishableKey, "Basic " + "x".repeat(1024)],
      [
        configuration.publishableKey,
        "Basic " + btoa("wrong:" + configuration.secretKey),
      ],
      [
        configuration.publishableKey,
        "Basic " + btoa("eb-job-dispatch:" + configuration.secretKey) + "\n",
      ],
      [configuration.publishableKey, "Basic " + btoa("eb-job-dispatch:wrong")],
      [configuration.publishableKey, "Bearer " + configuration.secretKey],
      [configuration.publishableKey, "Bearer user.token.signature"],
      [configuration.publishableKey, "Bearer " + configuration.publishableKey],
    ])
      expect(() =>
        requireJobServiceAuthorization(
          key ?? null,
          authorization ?? null,
          configuration,
        ),
      ).toThrow(/^unauthenticated$/);
    const longest = {
      ...configuration,
      secretKey: "sb_secret_" + "s".repeat(502),
    };
    expect(
      requireJobServiceAuthorization(
        longest.publishableKey,
        "Basic " + btoa("eb-job-dispatch:" + longest.secretKey),
        longest,
      ),
    ).toBeUndefined();
  });

  it("permits only fixed internal destinations and strict fenced inputs", () => {
    for (const operation of ["claim", "run", "yield"] as const)
      expect(jobDispatchDestination(reference, operation)).toBe(
        `https://${reference}.supabase.co/rest/v1/rpc/fn_job_${operation}`,
      );
    for (const operation of ["claim?select=*", "../fn_secret", "unknown", null])
      expect(() => jobDispatchDestination(reference, operation)).toThrow(
        /^invalid_input$/,
      );
    expect(() => jobDispatchDestination("example.invalid", "claim")).toThrow();
    expect(jobDispatchRequest("claim", {})).toEqual({ request: {} });
    expect(jobDispatchRequest("run", { ...held, batchSize: 200 })).toEqual({
      request: { ...held, batchSize: 200 },
    });
    expect(jobDispatchRequest("yield", held)).toEqual({ request: held });
    for (const operation of ["claim", "run", "yield"] as const)
      expect(() => jobDispatchRequest(operation, { actorId: id })).toThrow(
        /^invalid_input$/,
      );
  });
  it("reserves execution time for yield and caps each invocation", () => {
    expect(dispatchShouldYield(0, 0)).toBe(false);
    expect(dispatchShouldYield(39999, 7)).toBe(false);
    for (const elapsed of [NaN, Infinity, -1, 40000, 60000])
      expect(dispatchShouldYield(elapsed, 0)).toBe(true);
    expect(dispatchShouldYield(0, 8)).toBe(true);
  });
  it("admits bounded summary counts without private diagnostics or claim fields", () => {
    expect(
      dispatchSummarySchema.parse({
        state: "yielded",
        batches: 8,
        processed: 1600,
      }),
    ).toEqual({ state: "yielded", batches: 8, processed: 1600 });
    for (const patch of [
      { batches: 9 },
      { processed: 1601 },
      { jobId: id },
      { claimToken: id },
      { state: "unexpected" },
    ])
      expect(
        dispatchSummarySchema.safeParse({
          state: "yielded",
          batches: 1,
          processed: 1,
          ...patch,
        }).success,
      ).toBe(false);
  });
  it("sanitizes failures without revealing credential or upstream details", () => {
    expect(jobServiceFailure(new DomainError("unauthenticated"))).toEqual({
      status: 401,
      body: { error: "unauthenticated" },
    });
    expect(jobServiceFailure(new DomainError("invalid_input"))).toEqual({
      status: 400,
      body: { error: "invalid_input" },
    });
    for (const error of [
      new Error("private upstream details"),
      new DomainError("transport_outcome_unknown"),
    ])
      expect(jobServiceFailure(error)).toEqual({
        status: 503,
        body: { error: "capability_unavailable" },
      });
  });
});
