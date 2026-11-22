import { expect, it } from "vitest";
import {
  provisioningDefaultProjectKeys as keys,
  hostedServiceSecretKeySchema,
} from "../src/hosted-provisioning-keys.js";
const publishableKey = "sb_publishable_" + "p".repeat(32),
  secretKey = "sb_secret_" + "s".repeat(32);
const rows = () => [
  { name: "anon", type: "legacy", api_key: "legacy-ignored" },
  {
    name: "custom",
    type: "secret",
    api_key: "unrelated-private-key",
    secret_jwt_template: { role: "restricted" },
  },
  {
    name: "default",
    type: "publishable",
    api_key: publishableKey,
    hash: "ignored",
  },
  {
    name: "default",
    type: "secret",
    api_key: secretKey,
    secret_jwt_template: null,
    description: "ignored",
  },
];
it("selects the runtime default modern keys and discards unrelated provider fields", () => {
  const input = rows(),
    observed = keys(input);
  expect(observed).toEqual({ publishableKey, secretKey });
  expect(Object.isFrozen(observed)).toBe(true);
  input[2]!.api_key = "changed";
  expect(observed.publishableKey).toBe(publishableKey);
  expect(keys(rows().reverse())).toEqual(observed);
  expect(JSON.stringify(observed)).not.toMatch(/ignored|unrelated|restricted/);
});
it("accepts absent optional legacy fields and default template metadata", () => {
  const input = rows().map(({ secret_jwt_template: removed, ...rest }) => {
    void removed;
    return rest;
  });
  expect(
    keys([...input, { name: "opaque", type: undefined, api_key: null }]),
  ).toEqual({ publishableKey, secretKey });
  expect(keys([...input, { name: "another", type: null }])).toEqual({
    publishableKey,
    secretKey,
  });
});
it.each(["publishable", "secret"])(
  "refuses missing, renamed or duplicate default %s keys without choosing an arbitrary entry",
  (type) => {
    const input = rows();
    expect(() => keys(input.filter((key) => key.type !== type))).toThrow(
      "recovery_required",
    );
    expect(() =>
      keys(
        input.map((key) =>
          key.type === type ? { ...key, name: "renamed" } : key,
        ),
      ),
    ).toThrow("recovery_required");
    expect(() =>
      keys([
        ...input,
        input.find((key) => key.type === type && key.name === "default"),
      ]),
    ).toThrow("recovery_required");
  },
);
it.each(["publishable", "secret"])(
  "rejects hidden, malformed or exchanged %s values",
  (type) => {
    for (const value of [
      undefined,
      null,
      "",
      "masked",
      "sb_secret_" + "s".repeat(503),
      type === "secret" ? publishableKey : secretKey,
    ]) {
      expect(() =>
        keys(
          rows().map((key) =>
            key.type === type && key.name === "default"
              ? { ...key, api_key: value }
              : key,
          ),
        ),
      ).toThrow("capability_unavailable");
    }
  },
);
it("refuses malformed lists or entries without echoing private input", () => {
  for (const input of [
    null,
    {},
    [null],
    [{ type: "secret" }],
    [...rows(), { name: "bad", type: "unknown" }],
    [...rows(), { name: "bad", api_key: 12 }],
    [...rows(), { name: "bad", secret_jwt_template: [] }],
  ]) {
    expect(() => keys(input)).toThrow(/^capability_unavailable$/);
  }
});
it("does not treat a customized default secret template as the built-in service authority", () => {
  for (const template of [{}, { role: "service_role" }, { role: "restricted" }])
    expect(() =>
      keys(
        rows().map((key) =>
          key.type === "secret" && key.name === "default"
            ? { ...key, secret_jwt_template: template }
            : key,
        ),
      ),
    ).toThrow("capability_unavailable");
});
it("retains the existing service secret format and length bounds", () => {
  expect(hostedServiceSecretKeySchema.parse(secretKey)).toBe(secretKey);
  expect(
    hostedServiceSecretKeySchema.safeParse("sb_secret_" + "s".repeat(502))
      .success,
  ).toBe(true);
  for (const value of [
    publishableKey,
    "sb_secret_" + "s".repeat(19),
    "sb_secret_" + "s".repeat(503),
    secretKey + "\n",
  ])
    expect(hostedServiceSecretKeySchema.safeParse(value).success).toBe(false);
});
