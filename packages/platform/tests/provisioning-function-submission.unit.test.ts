import { expect, it } from "vitest";
import { createProvisioningFunctionSubmission as create } from "../src/provisioning-function-submission.js";
import { hostedFunctionCatalog } from "@essential-budget/core/hosted-function-artifacts";
import {
  uploadBuild,
  uploadIntent,
  credential,
} from "./provisioning-function-upload-fixture.js";
it("binds a complete captured release to fixed multipart metadata and bundle-only endpoints", () => {
  const build = uploadBuild(),
    intent = uploadIntent(),
    submission = create(build),
    source = build.sources.images;
  build.sources.images = "changed";
  build.functions.functions[0]!.sha256 = "c".repeat(64);
  build.buildId = "d".repeat(64);
  for (const definition of hostedFunctionCatalog) {
    const request = submission.request(intent, definition.service, credential),
      url = new URL(request.url);
    expect(url.origin).toBe("https://api.supabase.com");
    expect(url.pathname).toBe(
      "/v1/projects/abcdefghijklmnopqrst/functions/deploy",
    );
    expect([...url.searchParams.entries()]).toEqual([
      ["slug", definition.slug],
      ["bundleOnly", "1"],
    ]);
    expect(request.method).toBe("POST");
    expect(request.filename).toBe("index.js");
    expect(JSON.parse(request.metadata)).toEqual({
      entrypoint_path: "index.js",
      verify_jwt: definition.verifyJwt,
      name: definition.slug,
    });
    expect(new Headers(request.headers).has("content-type")).toBe(false);
    expect(new Headers(request.headers).get("authorization")).toBe(
      "Bearer " + credential.managementToken,
    );
    expect(Object.isFrozen(request)).toBe(true);
    expect(Object.isFrozen(request.headers)).toBe(true);
  }
  expect(submission.request(intent, "images", credential).source).toBe(source);
});
it("rejects missing or altered artifacts before constructing a release submission", () => {
  const build = uploadBuild();
  delete build.sources.images;
  expect(() => create(build)).toThrow();
  const changed = uploadBuild();
  changed.sources.images += " ";
  expect(() => create(changed)).toThrow("invalid_input");
});
it("refuses another original build or artifact set and invalid scope/service/credentials", () => {
  const submission = create(uploadBuild()),
    intent = uploadIntent();
  expect(() =>
    submission.request(
      { ...intent, setup: { ...intent.setup, buildId: "c".repeat(64) } },
      "images",
      credential,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() =>
    submission.request(
      {
        ...intent,
        manifest: {
          ...intent.manifest,
          functions: intent.manifest.functions.map((entry) => ({
            ...entry,
            byteSize: entry.byteSize + 1,
          })),
        },
      },
      "images",
      credential,
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() => submission.request(null, "images", credential)).toThrow();
  expect(() =>
    submission.request(intent, "../unrelated", credential),
  ).toThrow();
  expect(() => submission.request(intent, "images", {})).toThrow();
});
