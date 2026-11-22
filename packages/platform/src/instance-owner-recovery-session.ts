import {
  DomainError,
  domainErrorCodeSchema,
  uuidSchema,
} from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import {
  instanceMemberResetTokenMaterialSchema,
  type InstanceMemberResetTokenMaterial,
} from "@essential-budget/core/instance-member-reset-issue-state";
import {
  instanceOwnerRecoveryScopeSchema,
  instanceOwnerRecoveryFromSelection,
  instanceOwnerRecoveryIssuedMaterial,
  instanceOwnerRecoveryReadRequest,
  parseInstanceOwnerRecoveryRecord,
  mergeInstanceOwnerRecoveryRecords,
  type InstanceOwnerRecoveryRecord,
} from "@essential-budget/core/instance-owner-recovery-state";
import {
  instanceOwnerRecoveryCredentialSchema,
  type InstanceOwnerRecoveryReceipt,
} from "@essential-budget/core/instance-owner-recovery";
import type { InstanceOwnerRecoveryTransport } from "./hosted-instance-owner-recovery.js";
import type { ReadBatches } from "./read-batches.js";
import type { InstanceOwnerRecoveryJournal } from "./instance-owner-recovery-journal.js";
import { createMutationPipeline } from "./mutation-pipeline.js";
import { interruptible } from "./async-request.js";
import { instanceInvitationTokenDigest } from "./instance-invitation-digest.js";

type Entry = {
  record: InstanceOwnerRecoveryRecord;
  status:
    | "issuing"
    | "checking"
    | "repairing"
    | "uncertain"
    | "not-recorded"
    | "observed";
  receiptSaved: boolean;
  error: PlatformError | null;
};
type Operation = {
  requestId: string;
  key: string;
  kind: "issue" | "read" | "repair";
  controller: AbortController;
  entered: boolean;
  epoch: symbol;
};

/** One selected-connection view owns reset material; restored originals are read-only history. */
export function createInstanceOwnerRecoverySession(input: {
  scope: unknown;
  lifetime: AbortSignal;
  transport: Pick<InstanceOwnerRecoveryTransport, "issue" | "read">;
  journal: InstanceOwnerRecoveryJournal;
  tokens: { generate(signal: AbortSignal): unknown };
  readBatches?: ReadBatches;
}) {
  const parsedScope = instanceOwnerRecoveryScopeSchema.safeParse(input.scope);
  if (!parsedScope.success) throw platformError("invalid_input");
  const scope = parsedScope.data,
    parent = input.lifetime,
    lifetime = new AbortController(),
    issue = input.transport.issue.bind(input.transport),
    read = input.transport.read.bind(input.transport),
    readJournal = input.journal.read.bind(input.journal),
    put = input.journal.put.bind(input.journal),
    observe = input.journal.observe.bind(input.journal),
    generate = input.tokens.generate.bind(input.tokens),
    schedule = input.readBatches?.run.bind(input.readBatches),
    pipeline = createMutationPipeline(lifetime.signal),
    entries = new Map<string, Entry>(),
    material = new Map<string, InstanceMemberResetTokenMaterial>(),
    events = new EventTarget(),
    listeners = new Set<() => void>();
  let epoch = Symbol(),
    closed = false,
    retiring = false,
    recovering = false,
    recoveryError = false,
    error: PlatformError | null = null,
    operation: Operation | null = null;

  function snapshot() {
    return Object.freeze({
      status: closed ? ("closed" as const) : ("ready" as const),
      busy: recovering || operation !== null,
      recoveryError,
      error,
      entries: Object.freeze(
        [...entries.values()].map((entry) =>
          Object.freeze({
            instanceId: entry.record.intent.instanceId,
            requestId: entry.record.intent.requestId,
            target: entry.record.intent.target,
            receipt: entry.record.receipt,
            status: entry.status,
            receiptSaved: entry.receiptSaved,
            hasMaterial: material.has(
              `${entry.record.intent.instanceId}:${entry.record.intent.requestId}`,
            ),
            error: entry.error,
          }),
        ),
      ),
    });
  }
  let state = snapshot();
  function publish() {
    state = snapshot();
    events.dispatchEvent(new Event("change"));
  }
  function active() {
    if (closed || retiring) throw platformError("cancelled");
  }
  function idle() {
    active();
    if (recovering || operation !== null) throw platformError("retry_later");
  }
  function current(value: Operation) {
    if (
      closed ||
      retiring ||
      epoch !== value.epoch ||
      operation !== value ||
      value.controller.signal.aborted
    )
      throw platformError(
        value.kind === "issue" && value.entered
          ? "transport_outcome_unknown"
          : "cancelled",
        value.requestId,
      );
  }
  function safe(
    cause: unknown,
    fallback: "retry_later" | "transport_outcome_unknown",
    requestId?: string,
  ) {
    const parsed = platformErrorSchema.safeParse(cause);
    const domain = domainErrorCodeSchema.safeParse(
      cause instanceof DomainError ? cause.code : undefined,
    );
    const result = platformError(
      parsed.success
        ? parsed.data.code
        : domain.success
          ? domain.data
          : fallback,
      requestId,
    );
    Object.freeze(result.parameters);
    return Object.freeze(result);
  }
  function loadJournal(guard: () => void) {
    guard();
    const values = readJournal(),
      captured = new Map<string, Entry>();
    for (const [key, entry] of entries)
      captured.set(key, { ...entry, receiptSaved: false });
    for (const raw of values) {
      guard();
      const record = parseInstanceOwnerRecoveryRecord(raw);
      if (JSON.stringify(record.scope) !== JSON.stringify(scope))
        throw platformError("invalid_input");
      const id = `${record.intent.instanceId}:${record.intent.requestId}`,
        prior = captured.get(id),
        merged = prior
          ? mergeInstanceOwnerRecoveryRecords(prior.record, record)
          : record;
      captured.set(id, {
        record: merged,
        status: merged.receipt === null ? "uncertain" : "observed",
        receiptSaved:
          merged.receipt !== null &&
          JSON.stringify(merged.receipt) === JSON.stringify(record.receipt),
        error: null,
      });
    }
    guard();
    entries.clear();
    for (const [id, entry] of captured) entries.set(id, entry);
    recoveryError = [...entries.values()].some(
      (entry) => entry.record.receipt !== null && !entry.receiptSaved,
    );
  }
  function recover() {
    idle();
    recovering = true;
    const captured = epoch;
    try {
      loadJournal(() => {
        active();
        if (epoch !== captured) throw platformError("cancelled");
      });
      error = null;
    } catch {
      if (!closed && epoch === captured) {
        recoveryError = true;
        error = safe(null, "retry_later");
      }
    } finally {
      if (epoch === captured) {
        recovering = false;
        if (!closed) publish();
      }
    }
    return state;
  }
  function saveReceipt(entry: Entry, value: Operation) {
    try {
      put(entry.record.intent);
      current(value);
      observe(entry.record.intent, entry.record.receipt);
      current(value);
      entry.receiptSaved = true;
      entry.error = null;
      recoveryError = [...entries.values()].some(
        (item) => item.record.receipt !== null && !item.receiptSaved,
      );
    } catch {
      current(value);
      entry.receiptSaved = false;
      recoveryError = true;
      entry.error = safe(null, "retry_later", value.requestId);
    }
  }
  function observed(entry: Entry, receipt: unknown, value: Operation) {
    current(value);
    try {
      entry.record = mergeInstanceOwnerRecoveryRecords(entry.record, {
        ...entry.record,
        receipt,
      });
    } catch {
      throw platformError(
        value.kind === "issue" ? "transport_outcome_unknown" : "retry_later",
        value.requestId,
      );
    }
    if (entry.record.receipt === null)
      throw platformError(
        value.kind === "issue" ? "transport_outcome_unknown" : "retry_later",
        value.requestId,
      );
    entry.status = "observed";
    saveReceipt(entry, value);
    return entry.record.receipt;
  }
  async function run<T extends InstanceOwnerRecoveryReceipt | null>(
    kind: Operation["kind"],
    instanceInput: unknown,
    requestInput: unknown,
    body: (value: Operation) => Promise<T>,
    caller?: AbortSignal,
  ) {
    idle();
    if (caller?.aborted) throw platformError("cancelled");
    const id = uuidSchema.safeParse(requestInput),
      instance = uuidSchema.safeParse(instanceInput);
    if (!id.success || !instance.success) throw platformError("invalid_input");
    const value: Operation = {
      kind,
      requestId: id.data,
      key: `${instance.data}:${id.data}`,
      controller: new AbortController(),
      entered: false,
      epoch,
    };
    operation = value;
    const abort = () => value.controller.abort();
    caller?.addEventListener("abort", abort, { once: true });
    let result: T;
    try {
      try {
        loadJournal(() => current(value));
      } catch {
        current(value);
        recoveryError = true;
        throw platformError("retry_later", value.requestId);
      }
      error = null;
      result = await body(value);
      current(value);
    } catch (cause) {
      let failure = safe(
        cause,
        kind === "issue" && value.entered
          ? "transport_outcome_unknown"
          : "retry_later",
        value.requestId,
      );
      if (
        closed ||
        epoch !== value.epoch ||
        operation !== value ||
        value.controller.signal.aborted
      )
        failure = safe(
          platformError(
            kind === "issue" && value.entered
              ? "transport_outcome_unknown"
              : "cancelled",
          ),
          "retry_later",
          value.requestId,
        );
      if (!closed && epoch === value.epoch && operation === value) {
        error = failure;
        if (
          kind === "issue" &&
          (failure.code !== "transport_outcome_unknown" ||
            value.controller.signal.aborted)
        )
          material.delete(value.key);
        const entry = entries.get(value.key);
        if (entry) {
          entry.error = failure;
          entry.status =
            entry.record.receipt === null ? "uncertain" : "observed";
        }
      }
      throw failure;
    } finally {
      caller?.removeEventListener("abort", abort);
      value.controller.abort();
      if (operation === value) operation = null;
      if (!closed && epoch === value.epoch) publish();
    }
    if (closed || epoch !== value.epoch)
      throw platformError(
        kind === "issue" && value.entered
          ? "transport_outcome_unknown"
          : "cancelled",
        value.requestId,
      );
    return result;
  }
  function clearView() {
    epoch = Symbol();
    material.clear();
    entries.clear();
    recovering = false;
    recoveryError = false;
    error = null;
    const prior = operation;
    operation = null;
    prior?.controller.abort();
  }
  function close() {
    if (closed || retiring) return;
    retiring = true;
    try {
      clearView();
      publish();
    } finally {
      retiring = false;
    }
  }
  function dispose() {
    if (closed) return;
    closed = true;
    clearView();
    parent.removeEventListener("abort", dispose);
    lifetime.abort();
    publish();
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  parent.addEventListener("abort", dispose, { once: true });
  if (parent.aborted) dispose();
  return Object.freeze({
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      if (closed) return () => {};
      listeners.add(listener);
      events.addEventListener("change", listener);
      return () => {
        listeners.delete(listener);
        events.removeEventListener("change", listener);
      };
    },
    recover,
    issue(
      requestId: unknown,
      selection: unknown,
      credentialInput: unknown,
      options: { signal?: AbortSignal } = {},
    ) {
      // Capture selection before asynchronous work or externally supplied storage callbacks.
      const parsedCredential =
        instanceOwnerRecoveryCredentialSchema.safeParse(credentialInput);
      if (
        !parsedCredential.success ||
        parsedCredential.data.projectReference !== scope.projectReference
      )
        return Promise.reject(platformError("invalid_input"));
      const credential = parsedCredential.data;
      let candidate;
      try {
        candidate = instanceOwnerRecoveryFromSelection({
          requestId,
          selection,
          projectReference: scope.projectReference,
          tokenDigest: "00".repeat(32),
        });
      } catch (cause) {
        return Promise.reject(safe(cause, "retry_later"));
      }
      return run(
        "issue",
        candidate.instanceId,
        requestId,
        async (value) => {
          const existing = entries.get(value.key);
          if (existing) {
            mergeInstanceOwnerRecoveryRecords(existing.record, {
              ...existing.record,
              intent: {
                ...candidate,
                tokenDigest: existing.record.intent.tokenDigest,
              },
              receipt: null,
            });
            if (existing.record.receipt === null)
              throw platformError("transport_outcome_unknown", value.requestId);
            return existing.record.receipt;
          }
          let generated: InstanceMemberResetTokenMaterial;
          try {
            const parsed = instanceMemberResetTokenMaterialSchema.safeParse(
              generate(value.controller.signal),
            );
            current(value);
            // Both capabilities use SHA-256 over canonical 32-byte lowercase hexadecimal text.
            if (
              !parsed.success ||
              instanceInvitationTokenDigest(parsed.data.token) !==
                parsed.data.tokenDigest
            )
              throw platformError("capability_unavailable");
            generated = parsed.data;
          } catch {
            current(value);
            throw platformError("capability_unavailable");
          }
          const record = parseInstanceOwnerRecoveryRecord({
            version: 1,
            scope,
            intent: { ...candidate, tokenDigest: generated.tokenDigest },
            receipt: null,
          });
          try {
            put(record.intent);
            current(value);
          } catch {
            current(value);
            recoveryError = true;
            throw platformError("retry_later", value.requestId);
          }
          const entry: Entry = {
            record,
            status: "issuing",
            receiptSaved: false,
            error: null,
          };
          for (const [id, prior] of entries)
            if (
              prior.record.intent.instanceId === record.intent.instanceId &&
              prior.record.intent.target.userId === record.intent.target.userId
            )
              material.delete(id);
          entries.set(value.key, entry);
          material.set(value.key, generated);
          return pipeline.executeMutation(
            "instance-owner-recovery",
            record.intent.target.userId,
            {
              operation: "issue",
              signal: value.controller.signal,
              optimisticUpdate() {
                current(value);
                publish();
              },
              rollback() {
                if (operation === value) entry.status = "uncertain";
              },
              async apiCall({ signal }) {
                current(value);
                const receipt = await issue(
                  {
                    ...record.intent,
                    managementToken: credential.managementToken,
                  },
                  {
                    signal,
                    dispatched() {
                      current(value);
                      value.entered = true;
                    },
                  },
                );
                if (!value.entered)
                  throw platformError(
                    "transport_outcome_unknown",
                    value.requestId,
                  );
                current(value);
                return observed(entry, receipt, value);
              },
            },
          );
        },
        options.signal,
      );
    },
    checkOriginal(
      instanceId: unknown,
      requestId: unknown,
      credentialInput: unknown,
      options: { signal?: AbortSignal } = {},
    ) {
      const credential =
        instanceOwnerRecoveryCredentialSchema.safeParse(credentialInput);
      if (
        !credential.success ||
        credential.data.projectReference !== scope.projectReference
      )
        return Promise.reject(platformError("invalid_input"));
      return run(
        "read",
        instanceId,
        requestId,
        async (value) => {
          const entry = entries.get(value.key);
          if (!entry) throw platformError("not_found", value.requestId);
          entry.status = "checking";
          entry.error = null;
          publish();
          current(value);
          const inspect = () => {
            current(value);
            return read(
              instanceOwnerRecoveryReadRequest(entry.record, credential.data),
              {
                signal: value.controller.signal,
              },
            );
          };
          const receipt = await interruptible(
            schedule ? schedule(inspect, value.controller.signal) : inspect(),
            value.controller.signal,
          );
          current(value);
          if (receipt === null) {
            entry.status =
              entry.record.receipt === null ? "not-recorded" : "observed";
            return entry.record.receipt;
          }
          return observed(entry, receipt, value);
        },
        options.signal,
      );
    },
    repairReceipt(
      instanceId: unknown,
      requestId: unknown,
      options: { signal?: AbortSignal } = {},
    ) {
      return run(
        "repair",
        instanceId,
        requestId,
        async (value) => {
          const entry = entries.get(value.key);
          if (!entry?.record.receipt)
            throw platformError("not_found", value.requestId);
          entry.status = "repairing";
          publish();
          current(value);
          saveReceipt(entry, value);
          entry.status = "observed";
          if (!entry.receiptSaved)
            throw platformError("retry_later", value.requestId);
          return entry.record.receipt;
        },
        options.signal,
      );
    },
    issuedMaterial(
      instanceInput: unknown,
      requestInput: unknown,
      now: unknown,
    ) {
      active();
      const id = uuidSchema.safeParse(requestInput),
        instance = uuidSchema.safeParse(instanceInput);
      if (!id.success || !instance.success)
        throw platformError("invalid_input");
      const key = `${instance.data}:${id.data}`,
        entry = entries.get(key),
        owned = material.get(key);
      if (!entry?.record.receipt || !owned) throw platformError("not_found");
      try {
        return instanceOwnerRecoveryIssuedMaterial(
          entry.record.receipt,
          owned.token,
          now,
        );
      } catch (cause) {
        material.delete(key);
        publish();
        throw safe(cause, "retry_later");
      }
    },
    close,
    dispose,
  });
}
