import { expect, vi } from "vitest";
import {
  bootstrapSchema,
  budgetEntitySchema,
  budgetMembersResultSchema,
  budgetSharingInvitationsResultSchema,
  budgetMemberCommandSchema,
  budgetSharingModeCommandSchema,
  budgetInvitationWriteCommandSchema,
  budgetInvitationCancelCommandSchema,
  budgetCommandSchema,
  createBrowserSession,
  type BudgetMember,
} from "@essential-budget/platform";
import { memberId as id } from "./sharing-fixture.js";
export { id };
const timestamp = "2026-11-15T12:00:00.000Z";
function memoryStorage(beforeWrite?: (key: string) => void): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      beforeWrite?.(key);
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => values.clear(),
  };
}
/** Real browser session and scoped owners with a validated synthetic RPC boundary. */
export function budgetSharingFixture(
  options: { missingStorage?: boolean } = {},
) {
  const reference = "a".repeat(20),
    origin = `https://${reference}.supabase.co`;
  const connection = {
    id: id(10),
    name: "Synthetic group",
    projectReference: reference,
    publishableKey: "sb_publishable_" + "p".repeat(32),
  };
  const state = {
    revision: 0,
    personalRevision: 0,
    lost: false,
    members: [
      {
        userId: id(1),
        email: "owner@example.invalid",
        role: "owner",
        active: true,
        version: 1,
        createdAt: timestamp,
      },
      {
        userId: id(2),
        email: "viewer@example.invalid",
        role: "view",
        active: true,
        version: 1,
        createdAt: timestamp,
      },
      {
        userId: id(3),
        email: "coowner@example.invalid",
        role: "owner",
        active: true,
        version: 1,
        createdAt: timestamp,
      },
    ] as BudgetMember[],
    budget: budgetEntitySchema.parse({
      id: id(20),
      name: "Synthetic sharing",
      currency: "USD",
      permission: "owner",
      version: 1,
      receiptsFirst: false,
      shareDetailsVisibleToAll: false,
      sharingMode: "shared",
      isAiGenerated: false,
      themeId: null,
      iconSetId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    }),
    invitations: budgetSharingInvitationsResultSchema.parse({
      budgetId: id(20),
      actorId: id(1),
      budgetVersion: 1,
      permission: "owner",
      scopeRevision: 0,
      shareDetailsVisibleToAll: false,
      invitations: [
        {
          id: id(30),
          recipientId: null,
          recipientEmail: "invited@example.invalid",
          inviterId: id(1),
          inviterEmail: "owner@example.invalid",
          role: "view",
          version: 1,
          createdAt: timestamp,
          expiresAt: null,
        },
      ],
    }).invitations,
  };
  const receipts = new Map<string, unknown>(),
    commands: unknown[] = [];
  const actor = () => state.members.find((member) => member.userId === id(1));
  const list = () => ({
    scopeRevision: state.personalRevision,
    budgets: actor() ? [{ ...state.budget, permission: actor()!.role }] : [],
  });
  const bootstrap = () =>
    bootstrapSchema.parse({
      state: "ready",
      mode: "hosted",
      instanceId: id(90),
      user: { id: id(1), email: "owner@example.invalid" },
      instanceRole: "member",
      preferences: {
        language: "en",
        formatLocale: "en-US",
        appearance: "device",
      },
      timezone: "UTC",
      selectedBudgetId: null,
      localRecoveryRequired: false,
      welcomeComplete: true,
      scopeRevision: state.personalRevision,
      budgets: list().budgets.map(
        ({ id, name, currency, version, permission }) => ({
          id,
          name,
          currency,
          version,
          permission,
        }),
      ),
    });
  const session = {
    access_token:
      "e30." +
      Buffer.from(
        JSON.stringify({
          sub: id(1),
          role: "authenticated",
          session_id: id(101),
          iss: `${origin}/auth/v1`,
          aud: "authenticated",
          exp: 4102444800,
        }),
      ).toString("base64url") +
      ".synthetic",
    refresh_token: "synthetic-refresh-token",
    expires_in: 3600,
    expires_at: 4102444800,
    token_type: "bearer",
    user: {
      id: id(1),
      email: "owner@example.invalid",
      aud: "authenticated",
      role: "authenticated",
      app_metadata: {},
      user_metadata: {},
      created_at: timestamp,
    },
  };
  function reply(url: string, value: unknown, status = 200) {
    const response = new Response(
      status === 204 ? null : JSON.stringify(value),
      {
        status,
        headers: {
          "content-type": "application/json",
          "x-supabase-api-version": "2024-01-01",
        },
      },
    );
    Object.defineProperty(response, "url", { value: url });
    return response;
  }
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("/token?")) return reply(url, session);
    if (url.includes("/logout?")) return reply(url, null, 204);
    const name = new URL(url).pathname.split("/").at(-1);
    if (name === "fn_session_bootstrap") return reply(url, bootstrap());
    if (name === "fn_budgets_read") return reply(url, list());
    if (
      name === "fn_budget_members_read" ||
      name === "fn_budget_sharing_invitations_read"
    ) {
      if (
        !actor() ||
        (actor()!.role !== "owner" && !state.budget.shareDetailsVisibleToAll)
      )
        return reply(url, { code: "42501", message: "denied" }, 403);
      const base = {
        budgetId: id(20),
        actorId: id(1),
        budgetVersion: state.budget.version,
        scopeRevision: state.revision,
        shareDetailsVisibleToAll: state.budget.shareDetailsVisibleToAll,
      };
      return reply(
        url,
        name === "fn_budget_members_read"
          ? budgetMembersResultSchema.parse({ ...base, members: state.members })
          : budgetSharingInvitationsResultSchema.parse({
              ...base,
              permission: actor()!.role,
              invitations: state.invitations,
            }),
      );
    }
    const raw: unknown =
      typeof init.body === "string" ? JSON.parse(init.body) : null;
    if (!raw || typeof raw !== "object" || !("request" in raw))
      throw new Error("Synthetic request required");
    const command =
      name === "fn_budget_sharing_mode_set"
        ? budgetSharingModeCommandSchema.parse(raw.request)
        : name === "fn_budget_member_mutate"
          ? budgetMemberCommandSchema.parse(raw.request)
          : name === "fn_budget_invitation_cancel"
            ? budgetInvitationCancelCommandSchema.parse(raw.request)
            : name === "fn_budget_mutate"
              ? budgetCommandSchema.parse(raw.request)
              : budgetInvitationWriteCommandSchema.parse(raw.request);
    commands.push(command);
    if (
      command.command === "budget-sharing-mode.set" &&
      actor()?.role !== "owner"
    )
      return reply(url, { code: "42501", message: "denied" }, 403);
    if (receipts.has(command.requestId))
      return reply(url, receipts.get(command.requestId));
    if (
      command.command === "budget-sharing-mode.set" &&
      (command.expectedVersion !== state.budget.version ||
        command.expectedScopeRevision !== state.revision)
    )
      return reply(url, { code: "P0001", message: "EB_VERSION_CONFLICT" }, 409);
    state.revision += 1;
    state.personalRevision += 1;
    const base = {
      command: command.command,
      requestId: command.requestId,
      budgetId: id(20),
      actorId: id(1),
      scopeRevision: state.revision,
    };
    let receipt: unknown;
    if (command.command === "budget-sharing-mode.set") {
      const previousMode = state.budget.sharingMode;
      const removedMembers =
        command.mode === "personal"
          ? state.members.filter((row) => row.role !== "owner").length
          : 0;
      const cancelledInvitations =
        command.mode === "personal"
          ? state.invitations.filter((row) => row.role !== "owner").length
          : 0;
      if (command.mode === "personal") {
        state.members = state.members.filter((row) => row.role === "owner");
        state.invitations = state.invitations.filter(
          (row) => row.role === "owner",
        );
      }
      if (
        previousMode !== command.mode ||
        removedMembers ||
        cancelledInvitations
      )
        state.budget.version++;
      state.budget.sharingMode = command.mode;
      receipt = {
        ...base,
        previousMode,
        mode: command.mode,
        budgetVersion: state.budget.version,
        removedMembers,
        cancelledInvitations,
        committedAt: timestamp,
      };
    } else if (
      command.command === "budget-member.role.set" ||
      command.command === "budget-member.remove" ||
      command.command === "budget-member.leave"
    ) {
      const target = state.members.find(
        (row) =>
          row.userId ===
          (command.command === "budget-member.leave" ? id(1) : command.userId),
      );
      if (!target) throw new Error("Synthetic member required");
      receipt = {
        ...base,
        userId: target.userId,
        previousRole: target.role,
        role:
          command.command === "budget-member.role.set" ? command.role : null,
        memberVersion: target.version + 1,
      };
      state.members =
        command.command === "budget-member.role.set"
          ? state.members.map((row) =>
              row === target
                ? { ...row, role: command.role, version: row.version + 1 }
                : row,
            )
          : state.members.filter((row) => row !== target);
    } else if (command.command === "budget-invitation.issue") {
      const invitationId = id(40 + receipts.size);
      state.invitations.push({
        id: invitationId,
        recipientId: null,
        recipientEmail: command.email,
        inviterId: id(1),
        inviterEmail: "owner@example.invalid",
        role: command.role,
        version: 1,
        createdAt: timestamp,
        expiresAt: null,
      });
      receipt = {
        ...base,
        invitationId,
        recipientId: null,
        email: command.email,
        role: command.role,
        created: true,
        invitationVersion: 1,
        createdAt: timestamp,
        expiresAt: null,
      };
    } else if (
      command.command === "budget-invitation.role.set" ||
      command.command === "budget-invitation.bind" ||
      command.command === "budget-invitation.cancel"
    ) {
      const target = state.invitations.find(
        (row) => row.id === command.invitationId,
      );
      if (!target) throw new Error("Synthetic invitation required");
      target.version += 1;
      const changed = {
        ...base,
        invitationId: target.id,
        invitationVersion: target.version,
      };
      if (command.command === "budget-invitation.role.set") {
        target.role = command.role;
        receipt = { ...changed, role: command.role, changedAt: timestamp };
      } else if (command.command === "budget-invitation.bind") {
        target.recipientId = id(4);
        receipt = { ...changed, recipientId: id(4), boundAt: timestamp };
      } else {
        state.invitations = state.invitations.filter((row) => row !== target);
        receipt = { ...changed, revokedAt: timestamp };
      }
    } else if (command.command === "budget.update") {
      state.budget = budgetEntitySchema.parse({
        ...state.budget,
        ...command.patch,
        version: state.budget.version + 1,
      });
      receipt = {
        requestId: command.requestId,
        entities: [{ kind: "budget", entity: state.budget }],
        deleted: [],
        scopeRevision: state.personalRevision,
      };
    } else throw new Error("Unsupported synthetic write");
    receipts.set(command.requestId, receipt);
    if (state.lost) {
      state.lost = false;
      throw new Error("Synthetic lost response");
    }
    return reply(url, receipt);
  });
  let modeStorageBlocked = false;
  const storage = memoryStorage((key) => {
      if (
        modeStorageBlocked &&
        key.startsWith("essential-budget:budget-sharing-mode:")
      )
        throw new Error("Synthetic storage failure");
    }),
    controller = createBrowserSession({
      storage: memoryStorage(),
      fetch,
      ...(options.missingStorage ? {} : { mutationStorage: storage }),
    });
  async function signIn() {
    await controller.signIn({
      email: "owner@example.invalid",
      password: "synthetic-password",
    });
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  }
  return {
    state,
    storage,
    failModeStorage(blocked: boolean) {
      modeStorageBlocked = blocked;
    },
    controller,
    fetch,
    receipts,
    commands,
    signIn,
    async start() {
      controller.select(connection);
      await expect
        .poll(() => controller.getSnapshot().status)
        .toBe("signed-out");
      await signIn();
    },
    dispose: () => controller.dispose(),
  };
}
