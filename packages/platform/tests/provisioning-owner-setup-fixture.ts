import { isDeepStrictEqual } from "node:util";
import { expect } from "vitest";
import { z } from "zod";
import {
  parseProvisioningFirstOwnerIntent,
  parseProvisioningFirstOwnerRecord,
  type ProvisioningFirstOwnerRecord,
} from "@essential-budget/core/hosted-provisioning-first-owner";
import {
  parseRetiredProvisioningFirstOwner,
  type RetiredProvisioningFirstOwner,
} from "@essential-budget/core/hosted-provisioning-first-owner-recovery";
import { createProvisioningOwnerSetup } from "../src/server/provisioning-owner-setup.js";
import {
  provisioningFirstOwnerCatalog,
  provisioningFirstOwnerRead,
  provisioningFirstOwnerApply,
  provisioningFirstOwnerPrepare,
  provisioningFirstOwnerClaim,
  provisioningFirstOwnerFinalize,
  provisioningFirstOwnerHistoryCatalog,
  provisioningFirstOwnerHistoryRead,
  provisioningFirstOwnerSelectionApply,
  provisioningFirstOwnerSelect,
} from "../src/server/provisioning-first-owner-sql.js";
import {
  initializerFixture,
  record,
  credential,
  secretKey,
  signal,
} from "./provisioning-initializer-fixture.js";
import {
  firstOwnerRecord,
  firstOwnerIntent,
  firstOwnerReplacementRecord,
  firstOwnerRetiredRecord,
  instanceId,
} from "./provisioning-first-owner-fixture.js";
export { record, credential, secretKey, signal, firstOwnerIntent, instanceId };
export const password = "Synthetic owner password";
const requestSchema = z.object({
  query: z.string(),
  parameters: z.array(z.string()).optional(),
  read_only: z.boolean(),
});
const transitionSchema = z.object({ previous: z.unknown(), next: z.unknown() });
const createSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  password: z.string(),
  email_confirm: z.literal(true),
  app_metadata: z.object({
    essential_budget_setup_owner: z.object({
      requestId: z.uuid(),
      originId: z.uuid(),
      instanceId: z.uuid(),
    }),
  }),
});
function authUser(owner: ProvisioningFirstOwnerRecord) {
  return {
    id: owner.userId,
    email: owner.intent.email,
    role: "authenticated",
    email_confirmed_at: "2026-11-17T12:00:01Z",
    app_metadata: {
      essential_budget_setup_owner: {
        requestId: owner.intent.requestId,
        originId: owner.intent.originId,
        instanceId: owner.instanceId,
      },
    },
  };
}
export function ownerSetupFixture(configuration: unknown = {}) {
  const base = initializerFixture(configuration),
    originalFetch = base.effects.fetch.bind(base.effects),
    calls: { event: string; url: string; init: RequestInit }[] = [],
    onResponse: (
      event: string,
      init: RequestInit,
    ) => Promise<void> = async () => {};
  const state = {
    column: false,
    owner: null as ProvisioningFirstOwnerRecord | null,
    auth: null as ReturnType<typeof authUser> | null,
    archives: new Map<string, RetiredProvisioningFirstOwner>(),
    prepares: 0,
    claims: 0,
    creates: 0,
    grants: 0,
    finalizes: 0,
    selections: 0,
    passwords: [] as string[],
    applyAuth: true,
    finalReply: undefined as unknown,
    onResponse,
  };
  base.effects.fetch = async (url, init) => {
    let data: unknown,
      event: string,
      status = 201;
    if (url.includes("/auth/v1/admin/users")) {
      expect(new Headers(init.headers).get("apikey")).toBe(secretKey);
      expect(new Headers(init.headers).get("authorization")).toBe(
        "Bearer " + secretKey,
      );
      if (init.method === "POST") {
        const input = createSchema.parse(JSON.parse(String(init.body)));
        expect(state.owner?.dispatched).toBe(true);
        expect(input.id).toBe(state.owner!.userId);
        expect(input.email).toBe(state.owner!.intent.email);
        expect(base.state.settings.auth).toBe(true);
        state.creates++;
        state.passwords.push(input.password);
        if (state.applyAuth) state.auth = authUser(state.owner!);
        data = state.auth;
        status = 200;
        event = "auth-create";
      } else {
        expect(init.method).toBe("GET");
        expect(url.endsWith("/" + state.owner!.userId)).toBe(true);
        data = state.auth ?? { code: "user_not_found" };
        status = state.auth === null ? 404 : 200;
        event = "auth-read";
      }
    } else if (url.endsWith("/database/query")) {
      const request = requestSchema.parse(JSON.parse(String(init.body)));
      if (request.query === provisioningFirstOwnerCatalog) {
        data = state.column ? [{ supported: true }] : [];
        event = "owner-catalog";
      } else if (request.query === provisioningFirstOwnerRead) {
        data = [
          {
            owner: state.owner,
            empty: state.owner === null,
            instance_id: instanceId,
          },
        ];
        event = "owner-read";
      } else if (request.query === provisioningFirstOwnerHistoryCatalog) {
        data = state.archives.size ? [{ supported: true }] : [];
        event = "history-catalog";
      } else if (request.query === provisioningFirstOwnerHistoryRead) {
        const retired = state.archives.get(request.parameters![4]!) ?? null;
        data = [{ retired, empty: retired === null, instance_id: instanceId }];
        event = "history-read";
      } else if (request.query === provisioningFirstOwnerSelectionApply) {
        expect(request.parameters![0]).toBe(provisioningFirstOwnerSelect);
        const input = z
            .object({ previous: z.unknown(), selected: z.unknown() })
            .parse(JSON.parse(request.parameters![1]!)),
          previous = parseProvisioningFirstOwnerRecord(input.previous),
          selected = parseRetiredProvisioningFirstOwner(input.selected),
          archived = state.archives.get(selected.owner.intent.requestId);
        if (
          isDeepStrictEqual(state.owner, previous) &&
          isDeepStrictEqual(archived, selected)
        ) {
          expect(state.auth?.id).toBe(selected.owner.userId);
          state.archives.set(
            previous.intent.requestId,
            parseRetiredProvisioningFirstOwner(
              firstOwnerRetiredRecord(previous),
            ),
          );
          state.owner = parseProvisioningFirstOwnerRecord({
            ...selected.owner,
            provisionedAt: "2026-11-17T12:00:03.000Z",
          });
          state.grants++;
        }
        state.selections++;
        const retired = state.archives.get(previous.intent.requestId);
        data = [
          {
            selection:
              retired && archived
                ? { retired, selected: archived, current: state.owner }
                : null,
          },
        ];
        event = "owner-select";
      } else if (request.query === provisioningFirstOwnerApply) {
        if (request.parameters![0] === provisioningFirstOwnerPrepare) {
          const input = z
            .object({ intent: z.unknown() })
            .parse(JSON.parse(request.parameters![1]!));
          state.column = true;
          state.prepares++;
          state.owner ??= parseProvisioningFirstOwnerRecord({
            ...firstOwnerRecord(),
            intent: parseProvisioningFirstOwnerIntent(input.intent),
          });
          data = [{ owner: state.owner }];
          event = "owner-prepare";
        } else {
          if (request.parameters![0] === provisioningFirstOwnerClaim) {
            const input = transitionSchema.parse(
              JSON.parse(request.parameters![1]!),
            );
            state.claims++;
            const allowed =
              isDeepStrictEqual(state.owner, input.previous) &&
              state.auth === null;
            if (allowed)
              state.owner = parseProvisioningFirstOwnerRecord(input.next);
            data = [{ owner: allowed ? state.owner : null }];
            event = "owner-claim";
          } else {
            expect(request.parameters![0]).toBe(provisioningFirstOwnerFinalize);
            const input = z
              .object({ previous: z.unknown() })
              .parse(JSON.parse(request.parameters![1]!));
            expect(state.owner).toEqual(input.previous);
            expect(state.owner?.dispatched).toBe(true);
            expect(state.auth?.id).toBe(state.owner!.userId);
            state.finalizes++;
            if (state.owner!.provisionedAt === null) {
              state.owner = parseProvisioningFirstOwnerRecord({
                ...state.owner!,
                provisionedAt: "2026-11-17T12:00:03.000Z",
              });
              state.grants++;
            }
            data =
              state.finalReply === undefined
                ? [{ owner: state.owner }]
                : state.finalReply;
            event = "owner-finalize";
          }
        }
      } else return originalFetch(url, init);
    } else return originalFetch(url, init);
    calls.push({ event, url, init });
    await state.onResponse(event, init);
    const response = Response.json(data, { status });
    Object.defineProperty(response, "url", { value: url });
    return response;
  };
  const setup = createProvisioningOwnerSetup(
    base.build,
    configuration,
    base.effects,
    base.store,
    base.owner.signal,
  );
  return {
    ...base,
    ownerState: state,
    ownerCalls: calls,
    setup,
    provision: (input: unknown = password, caller = signal()) =>
      setup.provision(record, firstOwnerIntent(), credential, input, caller),
    selectPrior() {
      const previous = parseProvisioningFirstOwnerRecord(
          firstOwnerReplacementRecord(),
        ),
        selected = parseRetiredProvisioningFirstOwner(
          firstOwnerRetiredRecord(),
        );
      state.column = true;
      state.owner = previous;
      state.auth = authUser(selected.owner);
      state.archives.set(selected.owner.intent.requestId, selected);
      return {
        previous,
        selected,
        complete: (caller = signal()) =>
          setup.completeAttempt(record, previous, selected, credential, caller),
      };
    },
  };
}
