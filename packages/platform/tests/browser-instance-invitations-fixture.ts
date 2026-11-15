import { z } from "zod";
import {
  bootstrapSchema,
  instanceInvitationCommandSchema,
  instanceInvitationReceiptSchema,
  instanceInvitationsRequestSchema,
  sameInstanceInvitationCommand,
  type InstanceInvitationCommand,
  type InstanceInvitationReceipt,
} from "@essential-budget/core";
import { browserNotificationsFixture } from "./browser-notifications-fixture.js";
import { authResponse } from "./browser-auth-fixture.js";
import {
  instanceInvitationsFixture,
  instanceInvitationsId as id,
} from "./instance-invitations-fixture.js";
import {
  instanceIssueReceipt,
  instanceRevokeReceipt,
} from "./instance-invitation-fixture.js";

export function browserInstanceInvitationsFixture(
  options: Parameters<typeof browserNotificationsFixture>[0] = {},
) {
  const f = browserNotificationsFixture(options);
  let role: "administrator" | "member" = "administrator",
    lost = false,
    nextId = 900;
  const page = instanceInvitationsFixture(),
    calls: InstanceInvitationCommand[] = [];
  const receipts = new Map<
    string,
    { command: InstanceInvitationCommand; receipt: InstanceInvitationReceipt }
  >();
  f.overrides.set("fn_session_bootstrap", async (url, init) => {
    const response = await f.execute(url, init),
      value = bootstrapSchema.parse(await response.json());
    if (value.state !== "ready")
      throw new Error("Ready synthetic bootstrap required");
    return authResponse(url, { ...value, instanceRole: role });
  });
  f.overrides.set("fn_instance_invitations_read", (url, init) => {
    if (role !== "administrator")
      return authResponse(url, { code: "42501", message: "EB_DENIED" }, 403);
    const request = z
      .strictObject({ request: instanceInvitationsRequestSchema })
      .parse(JSON.parse(String(init.body))).request;
    return authResponse(url, {
      ...page,
      after: request.after,
      scopeRevision: f.server.revision,
      totalCount: page.items.length,
    });
  });
  f.overrides.set("fn_instance_invitation_mutate", (url, init) => {
    const command = z
      .strictObject({ request: instanceInvitationCommandSchema })
      .parse(JSON.parse(String(init.body))).request;
    calls.push(command);
    if (role !== "administrator")
      return authResponse(url, { code: "42501", message: "EB_DENIED" }, 403);
    let known = receipts.get(command.requestId);
    if (known && !sameInstanceInvitationCommand(known.command, command))
      throw new Error("Changed synthetic original");
    if (!known) {
      let receipt: InstanceInvitationReceipt;
      if (command.command === "instance-invitation.issue") {
        receipt = instanceInvitationReceiptSchema.parse({
          ...instanceIssueReceipt,
          requestId: command.requestId,
          invitationId: id(nextId++),
          scopeRevision: ++f.server.revision,
        });
        if (receipt.command !== "instance-invitation.issue")
          throw new Error("Synthetic issue expected");
        page.items.unshift({
          id: receipt.invitationId,
          createdBy: receipt.actorId,
          createdAt: receipt.createdAt,
          expiresAt: receipt.expiresAt,
          acceptedAt: null,
          revokedAt: null,
          declinedAt: null,
          version: 1,
        });
      } else {
        const row = page.items.find((row) => row.id === command.invitationId);
        if (!row || row.version !== command.expectedVersion || row.revokedAt)
          throw new Error("Invalid synthetic revocation");
        receipt = instanceInvitationReceiptSchema.parse({
          ...instanceRevokeReceipt,
          requestId: command.requestId,
          invitationId: row.id,
          invitationVersion: ++row.version,
          scopeRevision: ++f.server.revision,
        });
        row.revokedAt = instanceRevokeReceipt.revokedAt;
      }
      known = { command, receipt };
      receipts.set(command.requestId, known);
    }
    if (lost) {
      lost = false;
      throw new Error("Synthetic response lost after commit");
    }
    return authResponse(url, known.receipt);
  });
  return {
    ...f,
    invitationCalls: calls,
    invitationReceipts: receipts,
    setRole(value: typeof role) {
      role = value;
    },
    loseInvitationReply() {
      lost = true;
    },
    invitationPage: () => ({
      ...page,
      scopeRevision: f.server.revision,
      totalCount: page.items.length,
    }),
  };
}
