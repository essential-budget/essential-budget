import { expect, it } from "vitest";
import {
  INSTANCE_INVITATION_TOKEN_BYTES,
  instanceInvitationTokenSchema,
  instanceInvitationTokenMaterialSchema,
} from "../src/instance-invitation-token.js";
const token = "01".repeat(32),
  tokenDigest = "ab".repeat(32);
it("validates canonical transient material without implying entropy or a cryptographic match", () => {
  expect(INSTANCE_INVITATION_TOKEN_BYTES).toBe(32);
  expect(instanceInvitationTokenSchema.parse(token)).toBe(token);
  const input = { token, tokenDigest },
    parsed = instanceInvitationTokenMaterialSchema.parse(input);
  expect(parsed).toEqual(input);
  expect(parsed).not.toBe(input);
  parsed.token = "ff".repeat(32);
  expect(input.token).toBe(token);
});
it.each([
  null,
  undefined,
  {},
  [],
  1,
  "",
  "a".repeat(63),
  "a".repeat(65),
  "AB".repeat(32),
  "g".repeat(64),
  "a".repeat(64) + "\n",
  " " + token,
  token + " ",
])("rejects noncanonical token %#", (value) => {
  expect(instanceInvitationTokenSchema.safeParse(value).success).toBe(false);
  expect(
    instanceInvitationTokenMaterialSchema.safeParse({
      token: value,
      tokenDigest,
    }).success,
  ).toBe(false);
});
it.each([
  null,
  {},
  { token },
  { token, tokenDigest: "invalid" },
  { token, tokenDigest, requestId: "synthetic" },
  { token, tokenDigest, role: "administrator" },
  { token, tokenDigest, password: "synthetic" },
])("rejects incomplete or expanded transient material %#", (value) => {
  expect(instanceInvitationTokenMaterialSchema.safeParse(value).success).toBe(
    false,
  );
});
