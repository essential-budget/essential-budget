import { vi } from "vitest";
import { instanceAdmissionIntent } from "@essential-budget/core";
import { instanceInvitationTokenDigest } from "../src/instance-invitation-digest.js";
export const requestId = "00000000-0000-4000-8000-000000000001";
export const invitationId = "00000000-0000-4000-8000-000000000002";
export const userId = "00000000-0000-4000-8000-000000000003";
export const instanceId = "00000000-0000-4000-8000-000000000004";
export const sessionId = "00000000-0000-4000-8000-000000000005";
export const other = "00000000-0000-4000-8000-000000000006";
export const connection = {
  id: instanceId,
  projectReference: "a".repeat(20),
  name: "Synthetic group",
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
export const origin = `https://${connection.projectReference}.supabase.co`;
export const endpoint = origin + "/functions/v1/instance-admission";
export const create = {
  command: "instance-invitation.join",
  requestId,
  invitationId,
  token: "ab".repeat(32),
  kind: "create-account",
  email: " JOIN@EXAMPLE.TEST ",
  password: " original password ",
};
export const existing = {
  command: "instance-invitation.join",
  requestId,
  invitationId,
  token: create.token,
  kind: "existing-account",
};
export const intent = instanceAdmissionIntent(
  create,
  connection,
  instanceInvitationTokenDigest(create.token),
  null,
);
export const authenticatedIntent = instanceAdmissionIntent(
  existing,
  connection,
  intent.tokenDigest,
  userId,
);
export const receipt = {
  command: "instance-invitation.admit",
  requestId,
  invitationId,
  instanceId,
  actorId: userId,
  invitationVersion: 2,
  scopeRevision: 1,
  acceptedAt: "2026-11-15T12:00:00.000Z",
  membershipCreated: true,
};
export function accessToken(overrides = {}) {
  return (
    "e30." +
    Buffer.from(
      JSON.stringify({
        sub: userId,
        session_id: sessionId,
        role: "authenticated",
        iss: origin + "/auth/v1",
        aud: "authenticated",
        ...overrides,
      }),
    ).toString("base64url") +
    ".synthetic"
  );
}
export function reply(body: unknown = receipt, status = 200, url = endpoint) {
  const result = Response.json(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
  Object.defineProperty(result, "url", { value: url });
  return result;
}
export function storageFixture() {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return values.size;
    },
    key: vi.fn((index: number) => [...values.keys()][index] ?? null),
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      values.delete(key);
    }),
    clear: vi.fn(() => values.clear()),
  };
  return { values, storage };
}
