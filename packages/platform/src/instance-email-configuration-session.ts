import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import {
  parseInstanceEmailConfigurationRequest,
  instanceEmailConfigurationIntent,
  parseInstanceEmailConfigurationStatus,
  type InstanceEmailConfigurationStatus,
  type InstanceEmailConfigurationReceipt,
} from "@essential-budget/core/instance-email-configuration";
import {
  instanceEmailConfigurationRecoveryScopeSchema,
  parseInstanceEmailConfigurationRecord,
  mergeInstanceEmailConfigurationRecords,
  type InstanceEmailConfigurationRecord,
} from "@essential-budget/core/instance-email-configuration-recovery";
import { createMutationPipeline } from "./mutation-pipeline.js";
import { interruptible } from "./async-request.js";
import type { ReadBatches } from "./read-batches.js";
import type { InstanceEmailConfigurationJournal } from "./instance-email-configuration-journal.js";
import type { InstanceEmailConfigurationTransport } from "./hosted-instance-email-configuration.js";

type Entry = {
  record: Readonly<InstanceEmailConfigurationRecord>;
  status:
    | "prepared"
    | "saving"
    | "checking"
    | "uncertain"
    | "not-recorded"
    | "observed";
  receiptSaved: boolean;
  error: PlatformError | null;
};
type Operation = {
  controller: AbortController;
  requestId: string;
  dispatched: boolean;
  kind: "write" | "read";
};
/** A view owns transient work; durable originals survive close, sign-out and later authenticated recovery. */
export function createInstanceEmailConfigurationSession(input: {
  scope: unknown;
  lifetime: AbortSignal;
  journal: InstanceEmailConfigurationJournal;
  transport: InstanceEmailConfigurationTransport;
  readBatches?: ReadBatches;
  invalidated(error: PlatformError): void;
}) {
  const parsed = instanceEmailConfigurationRecoveryScopeSchema.safeParse(
    input.scope,
  );
  if (!parsed.success) throw platformError("invalid_input");
  const scope = Object.freeze(parsed.data),
    parent = input.lifetime,
    lifetime = new AbortController();
  const readJournal = input.journal.read.bind(input.journal),
    put = input.journal.put.bind(input.journal),
    observe = input.journal.observe.bind(input.journal),
    write = input.transport.write.bind(input.transport),
    readStatus = input.transport.status.bind(input.transport),
    read = input.transport.read.bind(input.transport),
    invalidated = input.invalidated.bind(input),
    schedule = input.readBatches?.run.bind(input.readBatches);
  const pipeline = createMutationPipeline(lifetime.signal),
    entries = new Map<string, Entry>(),
    events = new EventTarget(),
    listeners = new Set<() => void>();
  let epoch = Symbol(),
    currentEpoch = Symbol();
  let minimumVersion = 0;
  let configuration: Readonly<InstanceEmailConfigurationStatus> | null = null,
    configurationError: PlatformError | null = null,
    reading: { controller: AbortController; epoch: symbol } | null = null;
  let closed = false,
    retiring = false,
    recovering = false,
    recoveryError = false,
    error: PlatformError | null = null,
    operation: Operation | null = null;
  function snapshot() {
    return Object.freeze({
      status: closed ? ("closed" as const) : ("ready" as const),
      busy: recovering || operation !== null,
      configuration,
      configurationError,
      refreshing: reading !== null,
      recoveryError,
      error,
      entries: Object.freeze(
        [...entries.values()].map((entry) =>
          Object.freeze({
            requestId: entry.record.intent.requestId,
            intent: entry.record.intent,
            receipt: entry.record.receipt,
            status: entry.status,
            receiptSaved: entry.receiptSaved,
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
    active();
    if (operation !== value || value.controller.signal.aborted)
      throw platformError(
        value.dispatched ? "transport_outcome_unknown" : "cancelled",
        value.requestId,
      );
  }
  function loadJournal(guard: () => void) {
    guard();
    const values = readJournal(),
      captured = new Map<string, Readonly<InstanceEmailConfigurationRecord>>();
    for (const value of values) {
      guard();
      const record = parseInstanceEmailConfigurationRecord(value);
      if (
        record.scope.projectReference !== scope.projectReference ||
        record.scope.instanceId !== scope.instanceId ||
        record.scope.actorId !== scope.actorId
      )
        throw platformError("invalid_input");
      const prior = captured.get(record.intent.requestId);
      captured.set(
        record.intent.requestId,
        prior ? mergeInstanceEmailConfigurationRecords(prior, record) : record,
      );
    }
    guard();
    for (const [id, record] of captured) {
      const existing = entries.get(id);
      if (existing) {
        const merged = mergeInstanceEmailConfigurationRecords(
          existing.record,
          record,
        );
        existing.receiptSaved =
          merged.receipt !== null &&
          JSON.stringify(merged.receipt) === JSON.stringify(record.receipt);
        existing.record = merged;
        if (merged.receipt !== null) existing.status = "observed";
      } else
        entries.set(id, {
          record,
          status: record.receipt === null ? "uncertain" : "observed",
          receiptSaved: record.receipt !== null,
          error: null,
        });
      const receipt = entries.get(id)!.record.receipt;
      if (receipt !== null) observeVersion(receipt.version);
    }
    recoveryError = false;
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
        error = platformError("retry_later");
      }
    } finally {
      if (epoch === captured) {
        recovering = false;
        if (!closed) publish();
      }
    }
    return state;
  }
  function invalidateCurrent() {
    currentEpoch = Symbol();
    const previous = reading;
    reading = null;
    previous?.controller.abort();
    configuration = null;
    configurationError = null;
  }
  function observeVersion(version: number) {
    const previous = minimumVersion;
    minimumVersion = Math.max(minimumVersion, version);
    if (
      (configuration !== null && configuration.version < minimumVersion) ||
      (reading !== null && minimumVersion > previous)
    )
      invalidateCurrent();
  }
  async function refresh(options: { signal?: AbortSignal } = {}) {
    active();
    if (options.signal?.aborted) throw platformError("cancelled");
    invalidateCurrent();
    const value = { controller: new AbortController(), epoch: currentEpoch };
    reading = value;
    const abort = () => value.controller.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    const guard = () => {
      active();
      if (
        reading !== value ||
        currentEpoch !== value.epoch ||
        value.controller.signal.aborted
      )
        throw platformError("cancelled");
    };
    try {
      publish();
      const inspect = () => readStatus({ signal: value.controller.signal });
      const result = await interruptible(
        schedule ? schedule(inspect, value.controller.signal) : inspect(),
        value.controller.signal,
      );
      guard();
      const current = parseInstanceEmailConfigurationStatus(result);
      if (
        current.actorId !== scope.actorId ||
        current.instanceId !== scope.instanceId ||
        current.version < minimumVersion
      )
        throw platformError("retry_later");
      minimumVersion = current.version;
      configuration = current;
      configurationError = null;
      return current;
    } catch (cause) {
      const parsed = platformErrorSchema.safeParse(cause),
        failure = platformError(
          closed || reading !== value || value.controller.signal.aborted
            ? "cancelled"
            : parsed.success
              ? parsed.data.code
              : "retry_later",
        );
      if (!closed && reading === value) {
        configuration = null;
        configurationError = failure;
        if (
          ["denied", "unauthenticated", "membership_required"].includes(
            failure.code,
          )
        ) {
          dispose();
          try {
            invalidated(failure);
          } catch {
            /* Preserve the original refusal. */
          }
        }
      }
      throw failure;
    } finally {
      options.signal?.removeEventListener("abort", abort);
      value.controller.abort();
      if (reading === value) {
        reading = null;
        if (!closed) publish();
      }
    }
  }
  function saveReceipt(entry: Entry, value: Operation) {
    try {
      put(entry.record.intent);
      current(value);
      observe(entry.record.intent, entry.record.receipt);
      current(value);
      entry.receiptSaved = true;
      entry.error = null;
    } catch {
      if (!closed && operation === value) {
        entry.receiptSaved = false;
        recoveryError = true;
        entry.error = platformError("retry_later", value.requestId);
      }
    }
  }
  function observed(entry: Entry, receipt: unknown, value: Operation) {
    current(value);
    try {
      const record = parseInstanceEmailConfigurationRecord({
        ...entry.record,
        receipt,
      });
      entry.record = mergeInstanceEmailConfigurationRecords(
        entry.record,
        record,
      );
    } catch {
      throw platformError("transport_outcome_unknown", value.requestId);
    }
    entry.status = "observed";
    observeVersion(entry.record.receipt!.version);
    saveReceipt(entry, value);
    current(value);
    return entry.record.receipt!;
  }
  function fail(cause: unknown, value: Operation, entry: Entry | undefined) {
    const parsed = platformErrorSchema.safeParse(cause);
    const code =
      closed || operation !== value
        ? value.dispatched
          ? "transport_outcome_unknown"
          : "cancelled"
        : parsed.success
          ? parsed.data.code
          : cause instanceof DomainError
            ? cause.code
            : value.dispatched
              ? "transport_outcome_unknown"
              : "retry_later";
    const failure = platformError(code, value.requestId);
    if (!closed && operation === value) {
      if (value.kind === "write" && value.dispatched) invalidateCurrent();
      error = failure;
      if (entry) {
        entry.error = failure;
        entry.status =
          entry.record.receipt !== null
            ? "observed"
            : value.dispatched || value.kind === "read"
              ? "uncertain"
              : "prepared";
      }
      if (["denied", "unauthenticated", "membership_required"].includes(code)) {
        dispose();
        try {
          invalidated(failure);
        } catch {
          /* The original refusal remains the result. */
        }
      }
    }
    return failure;
  }
  async function execute(
    valueInput: unknown,
    options: { signal?: AbortSignal } = {},
  ) {
    idle();
    const caller = options.signal;
    if (caller?.aborted) throw platformError("cancelled");
    let request;
    try {
      request = parseInstanceEmailConfigurationRequest(valueInput);
    } catch {
      throw platformError("invalid_input");
    }
    if (configuration === null)
      throw platformError("retry_later", request.requestId);
    if (request.expectedVersion !== configuration.version)
      throw platformError("version_conflict", request.requestId);
    const intent = instanceEmailConfigurationIntent(request);
    const value: Operation = {
      controller: new AbortController(),
      requestId: intent.requestId,
      dispatched: false,
      kind: "write",
    };
    operation = value;
    const abort = () => value.controller.abort();
    caller?.addEventListener("abort", abort, { once: true });
    let entry: Entry | undefined;
    try {
      try {
        loadJournal(() => current(value));
        current(value);
      } catch {
        current(value);
        recoveryError = true;
        throw platformError("retry_later", value.requestId);
      }
      const fresh = parseInstanceEmailConfigurationRecord({
          version: 1,
          scope,
          intent,
          receipt: null,
        }),
        existing = entries.get(intent.requestId);
      if (existing) {
        // Public intent cannot prove credential equality. Existing IDs are read-only originals.
        throw platformError("duplicate_request_mismatch", value.requestId);
      }
      entry = {
        record: fresh,
        status: "prepared",
        receiptSaved: false,
        error: null,
      };
      entries.set(intent.requestId, entry);
      try {
        put(intent);
        current(value);
      } catch {
        current(value);
        recoveryError = true;
        throw platformError("retry_later", value.requestId);
      }
      const writing = entry;
      invalidateCurrent();
      error = null;
      return await pipeline.executeMutation(
        "instance-email-configuration",
        intent.requestId,
        {
          operation: "write",
          signal: value.controller.signal,
          optimisticUpdate() {
            current(value);
            writing.status = "saving";
            publish();
          },
          rollback() {
            if (operation === value) writing.status = "prepared";
          },
          async apiCall({ signal }) {
            current(value);
            const receipt = await write(request, {
              signal,
              dispatched() {
                current(value);
                value.dispatched = true;
              },
            });
            current(value);
            if (signal.aborted)
              throw platformError("transport_outcome_unknown");
            return observed(writing, receipt, value);
          },
        },
      );
    } catch (cause) {
      throw fail(cause, value, entry);
    } finally {
      caller?.removeEventListener("abort", abort);
      value.controller.abort();
      if (operation === value) {
        operation = null;
        if (!closed) publish();
      }
    }
  }
  async function checkOriginal(
    requestInput: unknown,
    options: { signal?: AbortSignal } = {},
  ): Promise<Readonly<InstanceEmailConfigurationReceipt> | null> {
    idle();
    const caller = options.signal;
    if (caller?.aborted) throw platformError("cancelled");
    const id = uuidSchema.safeParse(requestInput);
    if (!id.success) throw platformError("invalid_input");
    const value: Operation = {
      controller: new AbortController(),
      requestId: id.data,
      dispatched: false,
      kind: "read",
    };
    operation = value;
    const abort = () => value.controller.abort();
    caller?.addEventListener("abort", abort, { once: true });
    let entry: Entry | undefined;
    try {
      try {
        loadJournal(() => current(value));
        current(value);
      } catch {
        current(value);
        recoveryError = true;
        throw platformError("retry_later", value.requestId);
      }
      entry = entries.get(id.data);
      if (!entry) throw platformError("invalid_input", value.requestId);
      if (entry.record.receipt !== null && !entry.receiptSaved) {
        saveReceipt(entry, value);
        current(value);
        return entry.record.receipt;
      }
      entry.status = "checking";
      entry.error = null;
      error = null;
      publish();
      const captured = entry;
      const inspect = () =>
        read(captured.record.intent, { signal: value.controller.signal });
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
    } catch (cause) {
      throw fail(cause, value, entry);
    } finally {
      caller?.removeEventListener("abort", abort);
      value.controller.abort();
      if (operation === value) {
        operation = null;
        if (!closed) publish();
      }
    }
  }
  function clearView() {
    epoch = Symbol();
    recovering = false;
    const previous = operation;
    operation = null;
    previous?.controller.abort();
    entries.clear();
    invalidateCurrent();
    minimumVersion = 0;
    error = null;
    recoveryError = false;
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
    recovering = false;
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
    write: execute,
    refresh,
    checkOriginal,
    close,
    dispose,
  });
}
