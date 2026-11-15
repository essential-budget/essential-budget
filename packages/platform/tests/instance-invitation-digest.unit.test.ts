import { expect, it } from "vitest";
import { instanceInvitationTokenDigest } from "../src/instance-invitation-digest.js";
// Fixed vectors independently calculated with the standard UTF-8 SHA-256 boundary.
it.each([
  [
    "0".repeat(64),
    "60e05bd1b195af2f94112fa7197a5c88289058840ce7c6df9693756bc6250f55",
  ],
  [
    "f".repeat(64),
    "df0790f236013511e91fa4532fb7761f62320a51a3868dabf4a13fe5f53e3263",
  ],
  [
    "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
    "6c86c6aac5fb24bcf5d9939cb7d7d5645ce39418f449e03b262dd4fa14b4b92b",
  ],
])(
  "hashes canonical token text with the fixed protocol vector %#",
  (token, digest) => {
    expect(instanceInvitationTokenDigest(token)).toBe(digest);
    expect(instanceInvitationTokenDigest(token)).toBe(digest);
  },
);
it.each([
  null,
  undefined,
  1,
  {},
  [],
  new Uint8Array(32),
  "",
  "0".repeat(63),
  "0".repeat(65),
  "AB".repeat(32),
  "g".repeat(64),
  "0".repeat(64) + "\n",
  "private-token",
  { token: "private-token" },
])("rejects invalid tokens without retaining input %#", (input) => {
  let caught: unknown;
  try {
    instanceInvitationTokenDigest(input);
  } catch (error) {
    caught = error;
  }
  expect(caught).toMatchObject({
    code: "invalid_input",
    message: "invalid_input",
  });
  expect(caught).not.toHaveProperty("cause");
  expect(String(caught)).not.toContain("private-token");
});
