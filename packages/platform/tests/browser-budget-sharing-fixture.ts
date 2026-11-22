import { z } from "zod";
import {
  budgetInvitationRoleCommandSchema,
  budgetInvitationRoleReceiptSchema,
  subscriptionRequestSchema,
  budgetListResultSchema,
  bootstrapSchema,
} from "@essential-budget/core";
import { browserPersonalSharingFixture } from "./browser-personal-sharing-fixture.js";
import { authResponse } from "./browser-auth-fixture.js";
import { memberFixture, memberId as id } from "./budget-members-fixture.js";
import { sharingInvitationsFixture } from "./budget-sharing-invitations-fixture.js";
import { invitationRoleReceipt } from "./budget-invitation-writes-fixture.js";
import { SyntheticSocket } from "./synthetic-realtime-fixture.js";

export function browserBudgetSharingFixture(
  options: Parameters<typeof browserPersonalSharingFixture>[0] = {},
) {
  const f = browserPersonalSharingFixture(options);
  f.server.accepted = true;
  const state = {
    revision: 1,
    permission: "owner" as "owner" | "edit" | "view" | null,
    visible: false,
    lost: false,
    calls: 0,
  };
  let members = memberFixture(),
    sharing = { ...sharingInvitationsFixture(), scopeRevision: 1 };
  const receipts = new Map<
    string,
    z.infer<typeof budgetInvitationRoleReceiptSchema>
  >();
  const initialRead = f.execute;
  f.overrides.set("fn_budgets_read", async (url, init) => {
    const result = budgetListResultSchema.parse(
      await (await initialRead(url, init)).json(),
    );
    return authResponse(url, {
      ...result,
      budgets: result.budgets
        .filter((row) => row.id !== id(20) || state.permission !== null)
        .map((row) =>
          row.id === id(20)
            ? {
                ...row,
                permission: state.permission,
                shareDetailsVisibleToAll: state.visible,
                sharingMode: "shared",
              }
            : row,
        ),
    });
  });
  f.overrides.set("fn_session_bootstrap", async (url, init) => {
    const result = bootstrapSchema.parse(
      await (await initialRead(url, init)).json(),
    );
    if (result.state !== "ready")
      throw new Error("Synthetic ready state required");
    return authResponse(url, {
      ...result,
      budgets: result.budgets
        .filter((row) => row.id !== id(20) || state.permission !== null)
        .map((row) =>
          row.id === id(20) ? { ...row, permission: state.permission } : row,
        ),
    });
  });
  const readMembers = (url: string) =>
    state.permission === null ||
    (state.permission !== "owner" && !state.visible)
      ? authResponse(url, { code: "42501", message: "EB_DENIED" }, 403)
      : authResponse(url, {
          ...members,
          scopeRevision: state.revision,
          shareDetailsVisibleToAll: state.visible,
          members: members.members.map((row) =>
            row.userId === id(1) ? { ...row, role: state.permission } : row,
          ),
        });
  const readSharing = (url: string) =>
    state.permission === null ||
    (state.permission !== "owner" && !state.visible)
      ? authResponse(url, { code: "42501", message: "EB_DENIED" }, 403)
      : authResponse(url, {
          ...sharing,
          scopeRevision: state.revision,
          permission: state.permission,
          shareDetailsVisibleToAll: state.visible,
        });
  f.overrides.set("fn_budget_members_read", readMembers);
  f.overrides.set("fn_budget_sharing_invitations_read", readSharing);
  f.overrides.set("fn_budget_invitation_role_set", async (url, init) => {
    const command = z
      .object({ request: budgetInvitationRoleCommandSchema })
      .parse(JSON.parse(String(init.body))).request;
    state.calls++;
    let receipt = receipts.get(command.requestId);
    if (!receipt) {
      state.revision++;
      receipt = budgetInvitationRoleReceiptSchema.parse({
        ...invitationRoleReceipt,
        command: command.command,
        requestId: command.requestId,
        budgetId: command.budgetId,
        invitationId: command.invitationId,
        role: command.role,
        actorId: id(1),
        invitationVersion: command.expectedVersion + 1,
        scopeRevision: state.revision,
      });
      receipts.set(command.requestId, receipt);
      sharing = {
        ...sharing,
        invitations: sharing.invitations.map((row) =>
          row.id === command.invitationId
            ? {
                ...row,
                role: command.role,
                version: command.expectedVersion + 1,
              }
            : row,
        ),
      };
    }
    if (state.lost) {
      state.lost = false;
      throw new Error("Synthetic sharing reply lost");
    }
    return authResponse(url, receipt);
  });
  f.overrides.set("fn_changes_read", async (url, init) => {
    const request = z
      .object({ request: subscriptionRequestSchema })
      .parse(JSON.parse(String(init.body))).request;
    if (request.scope.kind === "budget" && state.permission === null)
      return authResponse(url, { code: "42501", message: "EB_DENIED" }, 403);
    const revision =
      request.scope.kind === "budget" ? state.revision : f.server.revision;
    return authResponse(url, {
      ...request,
      state: "changes",
      scopeRevision: revision,
      minimumRetainedRevision: 0,
      changes: Array.from(
        { length: Math.max(0, revision - request.afterRevision) },
        (_, index) => ({
          entityKind: "budget",
          entityId: id(20),
          entityVersion: 1,
          operation: "invalidate",
          scopeRevision: request.afterRevision + index + 1,
          requestId: null,
        }),
      ),
    });
  });
  return {
    ...f,
    state,
    receipts,
    readSharing,
    setInvitationRole(role: "view" | "edit" | "owner", version: number) {
      sharing = {
        ...sharing,
        invitations: sharing.invitations.map((row) => ({
          ...row,
          role,
          version,
        })),
      };
    },
    removeInvitations() {
      sharing = { ...sharing, invitations: [] };
    },
    setMembers(value: typeof members) {
      members = value;
    },
    broadcastBudget() {
      const socket = SyntheticSocket.sockets[0];
      if (!socket) throw new Error("Synthetic budget channel required");
      socket.receive({
        topic: `realtime:eb:v1:budget:${id(20)}`,
        event: "broadcast",
        ref: null,
        join_ref: null,
        payload: {
          event: "change",
          payload: {
            id: id(20),
            protocolVersion: 1,
            scope: { kind: "budget", id: id(20) },
            changes: [
              {
                entityKind: "budget",
                entityId: id(20),
                entityVersion: 1,
                operation: "invalidate",
                scopeRevision: state.revision,
                requestId: null,
              },
            ],
          },
        },
      });
    },
  };
}
