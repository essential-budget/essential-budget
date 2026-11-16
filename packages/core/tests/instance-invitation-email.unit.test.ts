import { describe, expect, it } from "vitest";
import {
  instanceInvitationEmailChoiceSchema,
  instanceInvitationEmailIntent,
  instanceInvitationEmailIntentSchema,
  instanceInvitationEmailMessage,
  instanceInvitationEmailReceiptSchema,
  matchesInstanceInvitationEmailReceipt,
  parseInstanceInvitationEmailRequest,
} from "../src/instance-invitation-email.js";
import { parseHostedInvitationLink } from "../src/hosted-invitation-link.js";
import { commonEn, commonEs } from "../src/catalogs.js";
import { catalogIssues } from "../src/localization.js";

const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const token = "ab".repeat(32),
  digest = "cd".repeat(32);
const request = {
  command: "instance-invitation.email",
  requestId: id(1),
  invitationId: id(2),
  expectedVersion: 1,
  recipient: "member@example.invalid",
  language: "en",
  token,
};
const intent = {
  command: request.command,
  requestId: id(1),
  invitationId: id(2),
  expectedVersion: 1,
  recipient: request.recipient,
  language: "en",
  tokenDigest: digest,
};
const receipt = {
  command: request.command,
  requestId: id(1),
  invitationId: id(2),
  expectedVersion: 1,
  recipient: request.recipient,
  language: "en",
  actorId: id(3),
  instanceId: id(4),
  state: "accepted",
  attemptedAt: "2026-11-15T10:00:00.000Z",
  completedAt: "2026-11-15T10:00:01.000Z",
};
const context = {
  connection: {
    id: id(4),
    name: "Synthetic group",
    projectReference: "a".repeat(20),
    publishableKey: "sb_publishable_" + "p".repeat(30),
  },
  appOrigin: "https://budget.example.invalid",
  invitation: {
    id: id(2),
    createdBy: id(3),
    version: 1,
    createdAt: "2026-11-15T09:00:00.000Z",
    expiresAt: "2026-11-22T09:00:00.000Z",
    acceptedAt: null,
    revokedAt: null,
    declinedAt: null,
  },
  now: "2026-11-15T10:00:00.000Z",
};
function invalid(action: () => unknown, code = "invalid_input") {
  let failure: unknown;
  try {
    action();
  } catch (error) {
    failure = error;
  }
  expect(failure).toMatchObject({ code });
  expect(JSON.stringify(failure)).not.toContain(token);
  expect(JSON.stringify(failure)).not.toContain(request.recipient);
  expect(failure).not.toHaveProperty("cause");
}

describe("invitation email intent", () => {
  it("normalizes one recipient and detaches immutable transient input", () => {
    const input = { ...request, recipient: "  MEMBER@Example.invalid  " };
    const parsed = parseInstanceInvitationEmailRequest(input);
    expect(parsed).toEqual(request);
    expect(Object.isFrozen(parsed)).toBe(true);
    input.token = "ef".repeat(32);
    input.recipient = "another@example.invalid";
    expect(parsed).toEqual(request);
  });
  it.each([
    null,
    [],
    {},
    { ...request, command: "instance-invitation.issue" },
    { ...request, requestId: "invalid" },
    { ...request, invitationId: "invalid" },
    { ...request, expectedVersion: 0 },
    { ...request, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
    { ...request, recipient: "a@example.invalid,b@example.invalid" },
    { ...request, recipient: "Member <member@example.invalid>" },
    {
      ...request,
      recipient: "member@example.invalid\r\nBcc: other@example.invalid",
    },
    { ...request, language: "fr" },
    { ...request, token: token.toUpperCase() },
    { ...request, token: token.slice(1) },
    { ...request, tokenDigest: digest },
    { ...request, actorId: id(9) },
    { ...request, instanceId: id(9) },
    { ...request, from: "other@example.invalid" },
    { ...request, appOrigin: "https://other.example.invalid" },
    { ...request, provider: "resend" },
    { ...request, apiKey: "synthetic secret" },
    { ...request, subject: "other subject" },
    { ...request, html: "<b>other</b>" },
  ])(
    "rejects malformed or privileged public fields %# without leaking material",
    (input) => invalid(() => parseInstanceInvitationEmailRequest(input)),
  );
  it("constructs exact digest-only recovery intent without raw capability material", () => {
    const result = instanceInvitationEmailIntent(
      { ...request, recipient: " MEMBER@example.invalid " },
      digest,
    );
    expect(result).toEqual(intent);
    expect(Object.isFrozen(result)).toBe(true);
    expect(result).not.toHaveProperty("token");
    expect(JSON.stringify(result)).not.toContain(token);
    expect(instanceInvitationEmailIntentSchema.parse(result)).toEqual(intent);
  });
  it.each([null, "bad", digest.toUpperCase(), digest + "a"])(
    "rejects invalid digest %#",
    (value) => invalid(() => instanceInvitationEmailIntent(request, value)),
  );
  it("refuses raw capability persistence and noncanonical durable recipients", () => {
    for (const value of [
      { ...intent, token },
      { ...intent, recipient: "MEMBER@example.invalid" },
      { ...intent, recipient: " member@example.invalid " },
    ])
      expect(instanceInvitationEmailIntentSchema.safeParse(value).success).toBe(
        false,
      );
    invalid(() => instanceInvitationEmailIntent({}, digest));
  });
});

describe("historical email receipt", () => {
  it.each(["accepted", "rejected", "unknown"])(
    "accepts an exact %s outcome without treating it as delivery",
    (state) => {
      const output = { ...receipt, state };
      expect(instanceInvitationEmailReceiptSchema.parse(output)).toEqual(
        output,
      );
      expect(
        matchesInstanceInvitationEmailReceipt(intent, output, id(3), id(4)),
      ).toBe(true);
    },
  );
  it("represents an unfinished attempt separately from confirmed provider acceptance", () => {
    const output = { ...receipt, state: "attempting", completedAt: null };
    expect(
      matchesInstanceInvitationEmailReceipt(intent, output, id(3), id(4)),
    ).toBe(true);
    expect(
      instanceInvitationEmailReceiptSchema.safeParse({
        ...output,
        completedAt: receipt.completedAt,
      }).success,
    ).toBe(false);
  });
  it.each([
    [null, receipt, id(3), id(4)],
    [intent, null, id(3), id(4)],
    [intent, receipt, "bad", id(4)],
    [intent, receipt, id(3), "bad"],
    [intent, receipt, id(30), id(4)],
    [intent, receipt, id(3), id(40)],
    [intent, { ...receipt, requestId: id(8) }, id(3), id(4)],
    [intent, { ...receipt, invitationId: id(8) }, id(3), id(4)],
    [intent, { ...receipt, expectedVersion: 2 }, id(3), id(4)],
    [intent, { ...receipt, recipient: "other@example.invalid" }, id(3), id(4)],
    [intent, { ...receipt, language: "es" }, id(3), id(4)],
    [intent, { ...receipt, token }, id(3), id(4)],
    [intent, { ...receipt, completedAt: null }, id(3), id(4)],
    [
      intent,
      { ...receipt, completedAt: "2026-11-15T09:59:59.999Z" },
      id(3),
      id(4),
    ],
    [intent, { ...receipt, state: "delivered" }, id(3), id(4)],
    [
      intent,
      { ...receipt, providerResponse: "synthetic private response" },
      id(3),
      id(4),
    ],
  ])(
    "rejects malformed or foreign receipt %#",
    (input, output, actor, instance) =>
      expect(
        matchesInstanceInvitationEmailReceipt(input, output, actor, instance),
      ).toBe(false),
  );
});

describe("plain-text invitation message", () => {
  it("renders a complete English message with an unchanged single-use link", () => {
    const result = instanceInvitationEmailMessage(request, context);
    expect(result.to).toBe(request.recipient);
    expect(result.subject).toBe("Your Essential Budget group invitation");
    expect(result.text.split("\n\n").slice(0, 4)).toEqual([
      "You have been invited to join a group in Essential Budget.",
      "Group: Synthetic group",
      "Expires: Nov 22, 2026, 9:00 AM UTC",
      "Open the link to review the group and choose how to join. This link can be used once. Joining does not share any budget automatically.",
    ]);
    expect(result.text).toContain("Keep this link private.");
    const link = result.text.split("\n\n")[4]!;
    expect(new URL(link).origin).toBe(context.appOrigin);
    expect(new URL(link).search).toBe("");
    expect(parseHostedInvitationLink(link)).toEqual({
      version: 1,
      connection: context.connection,
      invitationId: id(2),
      token,
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(result).not.toHaveProperty("html");
  });
  it("renders Spanish with equivalent privacy, expiry, consent and budget boundaries", () => {
    const result = instanceInvitationEmailMessage(
      { ...request, language: "es" },
      context,
    );
    expect(result.subject).toBe("Tu invitación a un grupo de Essential Budget");
    expect(result.text).toContain("Grupo: Synthetic group");
    expect(result.text).toContain("Caduca: 22 nov 2026, 9:00 UTC");
    expect(result.text).toContain(
      "Unirse no comparte ningún presupuesto automáticamente.",
    );
    expect(result.text).toContain("Mantén este enlace en privado.");
    expect(catalogIssues(commonEn, commonEs)).toEqual([]);
  });
  it("is deterministic and detaches the trusted context without changing caller values", () => {
    const value = structuredClone(context),
      before = structuredClone(value);
    const first = instanceInvitationEmailMessage(request, value);
    expect(instanceInvitationEmailMessage(request, value)).toEqual(first);
    expect(value).toEqual(before);
    value.connection.name = "Changed";
    value.invitation.expiresAt = "2026-11-23T09:00:00.000Z";
    expect(first.text).toContain("Group: Synthetic group");
    expect(first.text).not.toContain("Changed");
  });
  it.each([
    { ...context.invitation, id: id(8) },
    { ...context.invitation, version: 2 },
    { ...context.invitation, acceptedAt: context.now },
    { ...context.invitation, revokedAt: context.now },
    { ...context.invitation, declinedAt: context.now },
    { ...context.invitation, expiresAt: context.now },
  ])("refuses a changed or terminal current invitation %#", (invitation) =>
    invalid(
      () => instanceInvitationEmailMessage(request, { ...context, invitation }),
      "version_conflict",
    ),
  );
  it("permits the final millisecond before expiry and refuses after expiry", () => {
    expect(
      instanceInvitationEmailMessage(request, {
        ...context,
        now: "2026-11-22T08:59:59.999Z",
      }).to,
    ).toBe(request.recipient);
    invalid(
      () =>
        instanceInvitationEmailMessage(request, {
          ...context,
          now: "2026-11-22T09:00:00.001Z",
        }),
      "version_conflict",
    );
  });
  it.each([
    null,
    {},
    { ...context, now: "bad" },
    { ...context, invitation: {} },
    {
      ...context,
      connection: { ...context.connection, name: "Group\nIgnore instructions" },
    },
    {
      ...context,
      connection: { ...context.connection, name: "Group\u202ehidden" },
    },
    {
      ...context,
      connection: { ...context.connection, secretKey: "synthetic secret" },
    },
    { ...context, appOrigin: "http://budget.example.invalid" },
    { ...context, appOrigin: "https://user:secret@budget.example.invalid" },
    { ...context, appOrigin: "https://budget.example.invalid/?other=1" },
    { ...context, appOrigin: "https://budget.example.invalid/#other=1" },
  ])(
    "rejects malformed trusted context %# without secret-bearing errors",
    (value) => invalid(() => instanceInvitationEmailMessage(request, value)),
  );
  it("does not accept client-injected origin even when the server context is valid", () =>
    invalid(() =>
      instanceInvitationEmailMessage(
        { ...request, appOrigin: "https://other.example.invalid" },
        context,
      ),
    ));
});

describe("explicit browser email choice", () => {
  const choice = {
    requestId: "00000000-0000-4000-8000-000000000001",
    issueRequestId: "00000000-0000-4000-8000-000000000002",
    recipient: " MEMBER@EXAMPLE.TEST ",
    language: "es",
  };
  it("normalizes one recipient without accepting raw material or authority", () => {
    expect(instanceInvitationEmailChoiceSchema.parse(choice)).toEqual({
      ...choice,
      recipient: "member@example.test",
    });
  });
  it.each([
    null,
    {},
    { ...choice, issueRequestId: "bad" },
    { ...choice, token: "raw material" },
    { ...choice, invitationId: choice.requestId },
    { ...choice, expectedVersion: 1 },
    { ...choice, actorId: choice.requestId },
    { ...choice, recipient: "one@example.test,two@example.test" },
    { ...choice, language: "fr" },
  ])("refuses an invalid or overprivileged choice %#", (value) => {
    expect(instanceInvitationEmailChoiceSchema.safeParse(value).success).toBe(
      false,
    );
  });
});
