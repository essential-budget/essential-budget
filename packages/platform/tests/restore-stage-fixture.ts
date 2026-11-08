import { vi } from "vitest";
import {
  budgetPortableKinds,
  portableManifestSchema,
} from "@essential-budget/core/portable-manifest";
import {
  restoreStageResultSchema,
  restoreStageLeaseSchema,
} from "@essential-budget/core/restore-staging";
import type { RestoreStagingCapability } from "../src/capability-contracts.js";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createRestoreStageSession } from "../src/restore-stage-session.js";
export const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const manifest = portableManifestSchema.parse({
  format: "essential-budget-portable-v1",
  contentVersion: 1,
  generationId: id(3),
  sourceId: id(4),
  createdAt: "2026-11-04T00:00:00.000Z",
  scope: "budget",
  currencyLocked: false,
  key: {
    keyId: id(5),
    recipient: "age1" + "q".repeat(58),
    identitySha256: "a".repeat(64),
  },
  firstPage: {
    id: id(6),
    ciphertextBytes: 200,
    ciphertextSha256: "a".repeat(64),
  },
  pageCount: 1,
  partCount: 2,
  imageCount: 0,
  contents: {
    ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
    budget: 1,
    "budget-guard": 1,
  },
});
export const request = { operation: "begin", requestId: id(1), manifest };
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
export function setup(mode: "hosted" | "local" = "hosted") {
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id(6), mode });
  const context = scope.bind(connection, {
    state: "ready",
    mode,
    instanceId: id(6),
    user: { id: id(4), email: null },
    instanceRole: "member",
    preferences: {
      language: "en",
      formatLocale: "en-US",
      appearance: "device",
    },
    timezone: "UTC",
    selectedBudgetId: null,
    localRecoveryRequired: false,
    welcomeComplete: false,
    scopeRevision: 0,
    budgets: [],
  });
  const lease = restoreStageLeaseSchema.parse({
    operation: "renew",
    stageId: id(2),
    state: "receiving",
    sourceId: manifest.sourceId,
    generationId: manifest.generationId,
    scope: manifest.scope,
    selectedStageIds: null,
    projectionOffset: 0,
    streams: [],
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
  });
  const stage = vi.fn<RestoreStagingCapability["stage"]>(
    async (_context, input) => {
      if (input.operation === "begin")
        return restoreStageResultSchema.parse({
          operation: "begin",
          requestId: input.requestId,
          stageId: id(2),
        });
      if (input.operation === "append")
        return restoreStageResultSchema.parse({
          operation: "append",
          stageId: input.stageId,
          entity: input.entity,
          nextOffset: input.offset + atob(input.payload).length,
          rows: 1,
          pendingBytes: 0,
        });
      if (input.operation === "finish")
        return { ...input, state: "rows-ready" };
      if (input.operation === "select") {
        lease.state = "rows-ready";
        lease.selectedStageIds = [...input.selectedStageIds];
        lease.streams = [
          { entity: "budget", rows: 130, nextOffset: 130, pendingBytes: 0 },
        ];
        return {
          operation: "select",
          stageId: input.stageId,
          selectedStages: input.selectedStageIds.length,
          rows: 130,
          allocated: 130,
        };
      }
      if (input.operation === "project") {
        const processed = Math.min(64, 130 - input.offset),
          nextOffset = input.offset + processed;
        lease.projectionOffset = nextOffset;
        return {
          ...input,
          processed,
          nextOffset,
          rows: 130,
          state: nextOffset === 130 ? "projected" : "projecting",
        };
      }
      if (input.operation === "review")
        return {
          ...input,
          state: "reviewed",
          validation: {
            stageId: input.stageId,
            state: "native-validated",
            selectedStages: 1,
            sourceRows: 130,
            trialRows: 130,
            budgets: 1,
          },
          images: {
            stageId: input.stageId,
            state: "images-verified",
            selectedStages: 1,
            images: 0,
          },
          preferences: {
            stageId: input.stageId,
            personalStageId: null,
            sha256: "a".repeat(64),
            settingsVersion: null,
            notificationsVersion: null,
            notificationKindCount: 0,
          },
        };
      if (input.operation === "discard")
        return { ...input, state: "absent", removed: 0 };
      return restoreStageResultSchema.parse({
        ...lease,
        operation: input.operation,
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      });
    },
  );
  const staging = { stage };
  return {
    scope,
    connection,
    context,
    lease,
    stage,
    staging,
    session: createRestoreStageSession({ connection, scope, staging }),
  };
}
