import { expect, it } from "vitest";
import {
  provisioningFunctionReadRequest as request,
  provisioningFunctionPublicationRequest as publishRequest,
} from "../src/provisioning-function-policy.js";
import { markProvisioningFunctionPublicationDispatched as dispatch } from "@essential-budget/core/hosted-provisioning-function-stage";
import { completeStage } from "./provisioning-function-stage-fixture.js";
const credential = { managementToken: "sbp_fc_synthetic_only" };
it("constructs only the fixed project function-list read and freezes its descriptor", () => {
  const result = request("abcdefghijklmnopqrst", credential);
  expect(result).toEqual({
    url: "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/functions",
    method: "GET",
    headers: {
      Authorization: "Bearer " + credential.managementToken,
      Accept: "application/json",
      "Cache-Control": "no-store",
    },
  });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.headers)).toBe(true);
});

it("constructs one fixed PUT for the complete claimed original and preserves exact body bytes", () => {
  const stage = dispatch(completeStage()),
    token = { ...credential },
    descriptor = publishRequest(stage, token);
  token.managementToken = "changed";
  expect(descriptor.url).toBe(
    "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/functions",
  );
  expect(descriptor.method).toBe("PUT");
  expect(descriptor.headers).toEqual({
    ...request(stage.intent.project.reference, credential).headers,
    "Content-Type": "application/json",
  });
  expect(Object.isFrozen(descriptor)).toBe(true);
  expect(Object.isFrozen(descriptor.headers)).toBe(true);
  expect(JSON.parse(descriptor.body)).toHaveLength(10);
  expect(JSON.parse(descriptor.body)[0]).toEqual({
    id: "synthetic-images",
    slug: "eb-images",
    name: "eb-images",
    status: "ACTIVE",
    version: 1,
    verify_jwt: true,
    entrypoint_path: "index.js",
    import_map: false,
    ezbr_sha256: "opaque-images",
  });
  expect(publishRequest(stage, credential).body).toBe(descriptor.body);
  expect(descriptor.body).not.toContain(credential.managementToken);
});
it("requires a claimed unmatched original and valid transient credentials before constructing publication", () => {
  const complete = completeStage(),
    claimed = dispatch(complete);
  expect(() => publishRequest(complete, credential)).toThrow(
    "duplicate_request_mismatch",
  );
  expect(() =>
    publishRequest(
      { ...claimed, publication: { dispatched: true, matched: true } },
      credential,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() => publishRequest(claimed, { managementToken: "" })).toThrow(
    "invalid_input",
  );
  expect(() => publishRequest(null, credential)).toThrow("invalid_input");
});
it("rejects path injection and invalid management credentials", () => {
  expect(() => request("../outside", credential)).toThrow("invalid_input");
  expect(() =>
    request("abcdefghijklmnopqrst", { managementToken: "" }),
  ).toThrow("invalid_input");
});
