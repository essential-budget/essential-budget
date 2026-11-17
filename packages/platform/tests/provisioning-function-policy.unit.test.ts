import { expect, it } from "vitest";
import { provisioningFunctionReadRequest as request } from "../src/provisioning-function-policy.js";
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
it("rejects path injection and invalid management credentials", () => {
  expect(() => request("../outside", credential)).toThrow("invalid_input");
  expect(() =>
    request("abcdefghijklmnopqrst", { managementToken: "" }),
  ).toThrow("invalid_input");
});
