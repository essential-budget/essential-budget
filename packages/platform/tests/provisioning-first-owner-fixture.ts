import {
  createProvisioningFirstOwnerIntent,
  markProvisioningFirstOwnerDispatched,
  parseProvisioningFirstOwnerRecord,
} from "@essential-budget/core/hosted-provisioning-first-owner";
import {
  migrationBuild,
  intent,
  origin,
  record,
} from "./provisioning-migration-fixture.js";
export {
  intent,
  origin,
  record,
  credential,
  currentProject,
} from "./provisioning-migration-fixture.js";
export const instanceId = "00000000-0000-4000-8000-000000000005";
export function firstOwnerBuild() {
  return { buildId: intent.buildId, migrations: migrationBuild().manifest };
}
export function firstOwnerIntent(current: unknown = origin) {
  return createProvisioningFirstOwnerIntent(
    {
      requestId: "00000000-0000-4000-8000-000000000003",
      email: "owner@example.invalid",
      origin: current,
      record,
    },
    intent.buildId,
  );
}
export function firstOwnerRecord() {
  return {
    format: 1 as const,
    intent: firstOwnerIntent(),
    instanceId,
    userId: "00000000-0000-4000-8000-000000000004",
    createdAt: "2026-11-17T12:00:01.000Z",
    dispatched: false,
    provisionedAt: null,
  };
}

export function firstOwnerReplacementIntent(previous = firstOwnerIntent()) {
  return {
    ...previous,
    requestId: "00000000-0000-4000-8000-000000000009",
    email: "corrected@example.invalid",
  };
}
export function firstOwnerRetiredRecord(
  previous: unknown = markProvisioningFirstOwnerDispatched(firstOwnerRecord()),
) {
  return {
    format: 1 as const,
    owner: parseProvisioningFirstOwnerRecord(previous),
    retiredAt: "2026-11-17T12:00:02.000Z",
  };
}
export function firstOwnerReplacementRecord() {
  return {
    ...firstOwnerRecord(),
    intent: firstOwnerReplacementIntent(),
    userId: "00000000-0000-4000-8000-000000000010",
    createdAt: "2026-11-17T12:00:02.000Z",
  };
}
