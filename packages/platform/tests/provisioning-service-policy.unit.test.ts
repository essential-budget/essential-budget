import { expect, it } from "vitest";
import {
  provisioningServiceReadRequest as read,
  provisioningServicePatchRequest as patch,
} from "../src/provisioning-service-policy.js";
const reference = "abcdefghijklmnopqrst",
  credential = { managementToken: "sbp_fc_synthetic_only" };
it.each(["auth", "realtime"] as const)(
  "constructs only the fixed %s read and literal desired patch",
  (service) => {
    const token = { ...credential },
      request = read(reference, service, token),
      change = patch(reference, service, token);
    token.managementToken = "changed";
    expect(request).toEqual({
      url:
        "https://api.supabase.com/v1/projects/" +
        reference +
        "/config/" +
        service,
      method: "GET",
      headers: {
        Authorization: "Bearer " + credential.managementToken,
        Accept: "application/json",
        "Cache-Control": "no-store",
      },
    });
    expect(change).toEqual({
      ...request,
      method: "PATCH",
      headers: { ...request.headers, "Content-Type": "application/json" },
      body:
        service === "auth"
          ? '{"disable_signup":true}'
          : '{"private_only":true}',
    });
    for (const value of [request, request.headers, change, change.headers])
      expect(Object.isFrozen(value)).toBe(true);
    expect(change.body).not.toContain(credential.managementToken);
  },
);
it("refuses arbitrary targets, settings and missing credentials", () => {
  expect(() => read("../outside", "auth", credential)).toThrow("invalid_input");
  expect(() =>
    patch(reference, "auth?disable_signup=false", credential),
  ).toThrow("invalid_input");
  expect(() => patch(reference, "auth", { managementToken: "" })).toThrow(
    "invalid_input",
  );
});
