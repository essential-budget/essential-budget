import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import { hostedFunctionServiceSchema } from "@essential-budget/core/hosted-function-artifacts";
import {
  parseProvisioningFunctionStageRecord,
  parseProvisioningFunctionStageReceipt,
  prepareProvisioningFunctionStage,
  markProvisioningFunctionStageDispatched,
  mergeProvisioningFunctionStages,
  observeProvisioningFunctionStage,
  recoverProvisioningFunctionStage,
  requireProvisioningFunctionCreationStage as creation,
  type ProvisioningFunctionStageRecord,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import type { ArchiveIndexFactory } from "./browser-archive-index-ports.js";
import { openProvisioningDatabase } from "./provisioning-database.js";

export const provisioningFunctionStageDatabaseName =
  "essential-budget:provisioning:functions:v1";

/**
 * Local original-only recovery; a protected remote claim remains required for cross-device dispatch.
 * Records are keyed by origin, so this store holds initial setup's record only and refuses an
 * upgrade's: each upgrade term needs its own journal (13.1).
 */
export async function openProvisioningFunctionStageStore(
  factory: ArchiveIndexFactory,
  lifetime: AbortSignal,
) {
  const database = await openProvisioningDatabase(factory, lifetime, {
    databaseName: provisioningFunctionStageDatabaseName,
    storeName: "stages",
    keyPath: "intent.originId",
  });
  if (database.signal.aborted) throw new DomainError("cancelled");
  const { dispose, transaction } = database;
  return Object.freeze({
    dispose,
    get signal(): AbortSignal {
      return database.signal;
    },
    /** A current protected read supplies this observation; recovery never returns a dispatch permit. */
    async recover(
      remoteInput: unknown,
      signal: AbortSignal,
    ): Promise<ProvisioningFunctionStageRecord> {
      const remote = creation(
        parseProvisioningFunctionStageRecord(remoteInput),
      );
      return transaction("readwrite", signal, (store, result) => {
        result.watch(store.get(remote.intent.originId), (previous) => {
          if (previous === undefined) {
            result.watch(store.add(remote), () => result.value(remote));
          } else {
            const current = parseProvisioningFunctionStageRecord(
                previous,
                remote.intent.originId,
              ),
              recovered = recoverProvisioningFunctionStage(current, remote);
            result.watch(store.put(recovered), () => result.value(recovered));
          }
        });
      });
    },
    async prepare(
      intent: unknown,
      signal: AbortSignal,
    ): Promise<ProvisioningFunctionStageRecord> {
      const record = creation(prepareProvisioningFunctionStage(intent));
      return transaction("readwrite", signal, (store, result) => {
        result.watch(store.get(record.intent.originId), (previous) => {
          if (previous === undefined) {
            result.watch(store.add(record), () => result.value(record));
          } else {
            result.value(
              mergeProvisioningFunctionStages(
                record,
                parseProvisioningFunctionStageRecord(
                  previous,
                  record.intent.originId,
                ),
              ),
            );
          }
        });
      });
    },
    async read(
      originId: string,
      signal: AbortSignal,
    ): Promise<ProvisioningFunctionStageRecord | null> {
      const checked = uuidSchema.safeParse(originId);
      if (!checked.success) throw new DomainError("invalid_input");
      return transaction("readonly", signal, (store, result) => {
        result.watch(store.get(checked.data), (record) =>
          result.value(
            record === undefined
              ? null
              : creation(
                  parseProvisioningFunctionStageRecord(record, checked.data),
                ),
          ),
        );
      });
    },
    /** Only this call's committed result can reserve its local dispatch; a loaded marker cannot. */
    async claim(
      intent: unknown,
      serviceInput: unknown,
      signal: AbortSignal,
    ): Promise<ProvisioningFunctionStageRecord | null> {
      const expected = creation(prepareProvisioningFunctionStage(intent)),
        checked = hostedFunctionServiceSchema.safeParse(serviceInput);
      if (!checked.success) throw new DomainError("invalid_input");
      const service = checked.data;
      return transaction("readwrite", signal, (store, result) => {
        result.watch(store.get(expected.intent.originId), (previous) => {
          if (previous === undefined) throw new DomainError("not_found");
          const current = mergeProvisioningFunctionStages(
            expected,
            parseProvisioningFunctionStageRecord(
              previous,
              expected.intent.originId,
            ),
          );
          if (current.stages[service].dispatched) {
            result.value(null);
            return;
          }
          const claimed = markProvisioningFunctionStageDispatched(
            current,
            service,
          );
          result.watch(store.put(claimed), () => result.value(claimed));
        });
      });
    },
    async observe(
      intent: unknown,
      receiptInput: unknown,
      signal: AbortSignal,
    ): Promise<ProvisioningFunctionStageRecord> {
      const expected = creation(prepareProvisioningFunctionStage(intent)),
        receipt = parseProvisioningFunctionStageReceipt(receiptInput);
      return transaction("readwrite", signal, (store, result) => {
        result.watch(store.get(expected.intent.originId), (previous) => {
          if (previous === undefined) throw new DomainError("not_found");
          const current = mergeProvisioningFunctionStages(
              expected,
              parseProvisioningFunctionStageRecord(
                previous,
                expected.intent.originId,
              ),
            ),
            updated = observeProvisioningFunctionStage(current, receipt);
          result.watch(store.put(updated), () => result.value(updated));
        });
      });
    },
  });
}
export type ProvisioningFunctionStageStore = Awaited<
  ReturnType<typeof openProvisioningFunctionStageStore>
>;
