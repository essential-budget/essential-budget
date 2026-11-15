import { describe, expect, it } from "vitest";
import {
  hostedInvitationLinkSchema,
  hostedInvitationLink,
  parseHostedInvitationLink,
} from "../src/hosted-invitation-link.js";
import {
  parseConnectionLink,
  rememberedConnectionsSchema,
} from "../src/hosted-connection.js";
import { DomainError } from "../src/primitives.js";

const connection = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Synthetic group",
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
const invitation = {
  version: 1,
  connection,
  invitationId: "00000000-0000-4000-8000-000000000002",
  token: "ab".repeat(32),
};
const origin = "https://budget.example.invalid";
const rawLink = (value: unknown) =>
  origin + "/#join=" + encodeURIComponent(JSON.stringify(value));

function expectRedactedFailure(run: () => unknown) {
  let failure: unknown;
  try {
    run();
  } catch (error) {
    failure = error;
  }
  expect(failure).toBeInstanceOf(DomainError);
  expect(failure).toMatchObject({ code: "invalid_input" });
  expect(String(failure)).not.toContain(invitation.token);
  expect(JSON.stringify(failure)).not.toContain(invitation.token);
  expect(failure).not.toHaveProperty("cause");
}

describe("copied instance invitation fragments", () => {
  it.each([
    origin,
    "https://budget.example.invalid:8443",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://[::1]:5173",
  ])(
    "round trips only public connection metadata and the capability at %s",
    (appOrigin) => {
      const link = hostedInvitationLink(invitation, appOrigin);
      const url = new URL(link);
      expect(url.origin).toBe(appOrigin);
      expect(url.pathname).toBe("/");
      expect(url.search).toBe("");
      expect(url.hash.startsWith("#join=")).toBe(true);
      expect(url.origin + url.pathname).not.toContain(invitation.token);
      const result = parseHostedInvitationLink(link);
      expect(result).toEqual(invitation);
      expect(result).not.toBe(invitation);
      expect(result.connection).not.toBe(connection);
    },
  );

  it("keeps capability material out of connection-only parsing and persisted metadata", () => {
    expect(() =>
      parseConnectionLink(hostedInvitationLink(invitation, origin)),
    ).toThrow();
    expect(
      rememberedConnectionsSchema.safeParse({
        selectedId: connection.id,
        connections: [invitation],
      }).success,
    ).toBe(false);
    expect(
      rememberedConnectionsSchema.safeParse({
        selectedId: connection.id,
        connections: [{ ...connection, token: invitation.token }],
      }).success,
    ).toBe(false);
    const parsed = parseHostedInvitationLink(
      hostedInvitationLink(invitation, origin),
    );
    parsed.connection.name = "Changed local copy";
    expect(connection.name).toBe("Synthetic group");
  });

  it.each([
    { version: 2 },
    { invitationId: "invalid" },
    { token: "a".repeat(63) },
    { token: "a".repeat(65) },
    { token: "AB".repeat(32) },
    { token: "x".repeat(64) },
    { token: " " + invitation.token },
    { token: invitation.token + " " },
    { expiresAt: "2099-01-01T00:00:00.000Z" },
    { permission: "owner" },
    { email: "member@example.invalid" },
    { password: "synthetic-password" },
    {
      connection: {
        ...connection,
        publishableKey: "sb_secret_" + "s".repeat(32),
      },
    },
    {
      connection: { ...connection, projectReference: "other.example.invalid" },
    },
    { connection: { ...connection, token: invitation.token } },
  ])("refuses malformed or authority-bearing payload fields: %j", (patch) => {
    const value = { ...invitation, ...patch };
    expect(hostedInvitationLinkSchema.safeParse(value).success).toBe(false);
    expectRedactedFailure(() => hostedInvitationLink(value, origin));
    expectRedactedFailure(() => parseHostedInvitationLink(rawLink(value)));
  });

  it.each([
    null,
    42,
    {},
    "",
    "x".repeat(8193),
    " " + rawLink(invitation),
    rawLink(invitation) + "\n",
    rawLink(invitation).replace("budget.", "budget.\t"),
    rawLink(invitation).replace("https:", "http:"),
    rawLink(invitation).replace("https:", "ftp:"),
    rawLink(invitation).replace("budget.", "user@budget."),
    rawLink(invitation).replace("budget.", ":password@budget."),
    rawLink(invitation).replace("/#", "/?token=" + invitation.token + "#"),
    rawLink(invitation).replace("/#", "/groups#"),
    rawLink(invitation).replace("#join=", "#connect="),
    rawLink(invitation) + "&extra=1",
    origin + "/#join=" + "x".repeat(4091),
    origin + "/#join=%",
    origin + "/#join=" + invitation.token,
    rawLink(null),
    rawLink([]),
  ])(
    "refuses unsafe or malformed input without exposing material: %#",
    (input) => {
      expectRedactedFailure(() => parseHostedInvitationLink(input));
    },
  );

  it.each([
    null,
    "x".repeat(8193),
    "https://budget.\nexample.invalid",
    "http://budget.example.invalid",
    "ftp://budget.example.invalid",
    "https://user@budget.example.invalid",
    "https://:password@budget.example.invalid",
    origin + "/?token=" + invitation.token,
    origin + "/#" + invitation.token,
    origin + "/groups",
  ])(
    "refuses an unsafe generation origin with a generic error: %#",
    (appOrigin) => {
      expectRedactedFailure(() => hostedInvitationLink(invitation, appOrigin));
    },
  );

  it("preserves encoded Unicode and punctuation as plain group metadata", () => {
    const value = {
      ...invitation,
      connection: { ...connection, name: "Grupo año / ? # & <label>" },
    };
    const link = hostedInvitationLink(value, origin);
    expect(parseHostedInvitationLink(link)).toEqual(value);
    expect(new URL(link).search).toBe("");
    expect(invitation.connection.name).toBe("Synthetic group");
  });
});
