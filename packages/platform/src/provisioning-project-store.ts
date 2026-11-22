import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import {
  parseProvisioningProjectRecord,
  markProvisioningProjectDispatched,
  mergeProvisioningProjectRecords,
  observeProvisioningProject,
  type ProvisioningProjectRecord,
} from "@essential-budget/core/hosted-provisioning-recovery";
import type { ArchiveIndexFactory } from "./browser-archive-index-ports.js";
import { openProvisioningDatabase } from "./provisioning-database.js";

export const provisioningProjectDatabaseName =
  "essential-budget:provisioning:v1";
export async function openProvisioningProjectStore(
  factory: ArchiveIndexFactory,
  lifetime: AbortSignal,
) {
  const database = await openProvisioningDatabase(factory, lifetime, {
    databaseName: provisioningProjectDatabaseName,
    storeName: "projects",
    keyPath: "intent.runId",
  });
  if (database.signal.aborted) throw new DomainError("cancelled");
  const { dispose, transaction } = database;

  return Object.freeze({
    dispose,
    get signal(): AbortSignal {
      return database.signal;
    },
    async prepare(
      intent: unknown,
      signal: AbortSignal,
    ): Promise<ProvisioningProjectRecord> {
      const record = parseProvisioningProjectRecord({
        format: 1,
        intent,
        dispatched: false,
        project: null,
      });
      return transaction("readwrite", signal, (store, result) => {
        result.watch(store.get(record.intent.runId), (previous) => {
          if (previous === undefined) {
            result.watch(store.add(record), () => result.value(record));
          } else {
            result.value(
              mergeProvisioningProjectRecords(
                record,
                parseProvisioningProjectRecord(previous, record.intent.runId),
              ),
            );
          }
        });
      });
    },
    async read(
      runId: string,
      signal: AbortSignal,
    ): Promise<ProvisioningProjectRecord | null> {
      const checked = uuidSchema.safeParse(runId);
      if (!checked.success) throw new DomainError("invalid_input");
      return transaction("readonly", signal, (store, result) => {
        result.watch(store.get(checked.data), (record) =>
          result.value(
            record === undefined
              ? null
              : parseProvisioningProjectRecord(record, checked.data),
          ),
        );
      });
    },
    async list(
      signal: AbortSignal,
    ): Promise<readonly ProvisioningProjectRecord[]> {
      return transaction("readonly", signal, (store, result) => {
        const records: ProvisioningProjectRecord[] = [];
        result.watch(store.openCursor(), (cursor) => {
          if (cursor === null) {
            result.value(Object.freeze(records));
            return;
          }
          const key = uuidSchema.safeParse(cursor.primaryKey);
          if (!key.success) throw new DomainError("invalid_input");
          records.push(parseProvisioningProjectRecord(cursor.value, key.data));
          cursor.continue();
        });
      });
    },
    /** A claim is usable only by this call after the read/write transaction completes. */
    async claim(
      intent: unknown,
      signal: AbortSignal,
    ): Promise<ProvisioningProjectRecord | null> {
      const expected = parseProvisioningProjectRecord({
        format: 1,
        intent,
        dispatched: false,
        project: null,
      });
      return transaction("readwrite", signal, (store, result) => {
        result.watch(store.get(expected.intent.runId), (previous) => {
          if (previous === undefined) throw new DomainError("not_found");
          const current = mergeProvisioningProjectRecords(
            expected,
            parseProvisioningProjectRecord(previous, expected.intent.runId),
          );
          if (current.dispatched) {
            result.value(null);
            return;
          }
          const claimed = markProvisioningProjectDispatched(current);
          result.watch(store.put(claimed), () => result.value(claimed));
        });
      });
    },
    async observe(
      intent: unknown,
      project: unknown,
      signal: AbortSignal,
    ): Promise<ProvisioningProjectRecord> {
      const observation = observeProvisioningProject(
        { format: 1, intent, dispatched: true, project: null },
        project,
      );
      return transaction("readwrite", signal, (store, result) => {
        result.watch(store.get(observation.intent.runId), (previous) => {
          if (previous === undefined) throw new DomainError("not_found");
          const current = parseProvisioningProjectRecord(
            previous,
            observation.intent.runId,
          );
          const updated = mergeProvisioningProjectRecords(
            observation,
            observeProvisioningProject(current, observation.project),
          );
          result.watch(store.put(updated), () => result.value(updated));
        });
      });
    },
  });
}
export type ProvisioningProjectStore = Awaited<
  ReturnType<typeof openProvisioningProjectStore>
>;
