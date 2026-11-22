import {
  instanceInvitationEmailIntent,
  instanceInvitationEmailReceiptSchema,
} from "@essential-budget/core/instance-invitation-email";
import { sessionContextSchema } from "@essential-budget/core";
import { instanceInvitationTokenDigest } from "../src/instance-invitation-digest.js";
import {
  connection,
  instanceId,
  userId,
  requestId,
  invitationId,
} from "./instance-admission-browser-fixture.js";
export const scope = {
  projectReference: connection.projectReference,
  instanceId,
  actorId: userId,
};
export const context = sessionContextSchema.parse({
  connectionId: connection.id,
  instanceId,
  userId,
  mode: "hosted",
  generation: 1,
});
export const request = {
  command: "instance-invitation.email",
  requestId,
  invitationId,
  expectedVersion: 1,
  recipient: "member@example.test",
  language: "en",
  token: "ab".repeat(32),
};
export const intent = instanceInvitationEmailIntent(
  request,
  instanceInvitationTokenDigest(request.token),
);
export function receipt(
  state: "accepted" | "rejected" | "unknown" | "attempting" = "accepted",
) {
  return instanceInvitationEmailReceiptSchema.parse({
    command: request.command,
    requestId,
    invitationId,
    expectedVersion: 1,
    recipient: request.recipient,
    language: request.language,
    actorId: userId,
    instanceId,
    state,
    attemptedAt: "2026-11-15T12:00:00.000Z",
    completedAt: state === "attempting" ? null : "2026-11-15T12:00:30.000Z",
  });
}
export const original = { version: 1, scope, intent, receipt: null };
export function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
