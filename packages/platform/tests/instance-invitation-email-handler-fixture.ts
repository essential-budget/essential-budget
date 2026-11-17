export const emailId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const emailService = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 100,
};
export const emailConfig = {
  service: emailService,
  connection: {
    id: emailId(6),
    name: "Synthetic group",
    projectReference: emailService.projectReference,
    publishableKey: emailService.publishableKey,
  },
  appOrigin: "https://budget.example.test",
  provider: {
    provider: "resend",
    sender: "sender@example.test",
    apiKey: "re_synthetic",
    timeoutMs: 100,
  },
};
export const emailRequest = {
  command: "instance-invitation.email",
  requestId: emailId(1),
  invitationId: emailId(2),
  expectedVersion: 1,
  recipient: "member@example.test",
  language: "en",
  token: "ab".repeat(32),
};
export const emailIdentity = {
  actorId: emailId(3),
  instanceId: emailId(4),
  sessionId: emailId(5),
  email: "admin@example.test",
};
export const emailReceipt = {
  command: emailRequest.command,
  requestId: emailRequest.requestId,
  invitationId: emailRequest.invitationId,
  expectedVersion: 1,
  recipient: emailRequest.recipient,
  language: "en",
  actorId: emailIdentity.actorId,
  instanceId: emailIdentity.instanceId,
  state: "attempting",
  attemptedAt: "2026-11-15T12:00:00.000Z",
  completedAt: null,
};
export const emailAttempt = {
  dispatch: true,
  attemptToken: emailId(7),
  receipt: emailReceipt,
  invitation: {
    id: emailRequest.invitationId,
    version: 1,
    createdBy: emailIdentity.actorId,
    createdAt: "2026-11-15T11:00:00.000Z",
    expiresAt: "2026-11-16T11:00:00.000Z",
    revokedAt: null,
    acceptedAt: null,
    declinedAt: null,
  },
};
export const emailOrigin = `https://${emailService.projectReference}.supabase.co`;
export const emailUrls = {
  identity: emailOrigin + "/rest/v1/rpc/fn_instance_admission_identity",
  reserve: emailOrigin + "/rest/v1/rpc/fn_instance_invitation_email_reserve",
  finish: emailOrigin + "/rest/v1/rpc/fn_instance_invitation_email_finish",
  ready: emailOrigin + "/rest/v1/rpc/fn_secret_service_ready",
  configuration:
    emailOrigin + "/rest/v1/rpc/fn_instance_email_configuration_use",
  provider: "https://api.resend.com/emails",
};
export function emailReply(url: string, body: unknown, status = 200) {
  const response = Response.json(body, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
export function emailHttpRequest(
  input: unknown = emailRequest,
  options: RequestInit = {},
) {
  return new Request(emailOrigin + "/functions/v1/instance-invitation-email", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer synthetic.user.signature",
    },
    body: JSON.stringify(input),
    ...options,
  });
}
