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
  instanceMemberResetIntent,
  parseInstanceMemberResetRedeem,
  type InstanceMemberResetOutcome,
} from "@essential-budget/core/instance-member-reset";
import {
  instanceMemberResetRecoveryScopeSchema,
  parseInstanceMemberResetRecord,
  mergeInstanceMemberResetRecords,
  instanceMemberResetRecoveryRequest,
  type InstanceMemberResetRecord,
} from "@essential-budget/core/instance-member-reset-recovery";
import type { InstanceMemberResetJournal } from "./instance-member-reset-journal.js";
import type { InstanceMemberResetTransport } from "./hosted-instance-member-reset.js";
import type { ReadBatches } from "./read-batches.js";
import { createMutationPipeline } from "./mutation-pipeline.js";
import { interruptible } from "./async-request.js";
import { instanceInvitationTokenDigest } from "./instance-invitation-digest.js";

type Entry = {
  record: InstanceMemberResetRecord;
  status: "redeeming" | "checking" | "repairing" | "uncertain" | "observed";
  outcomeSaved: boolean;
  error: PlatformError | null;
};
type Operation = {
  requestId: string;
  kind: "redeem" | "read" | "repair";
  controller: AbortController;
  entered: boolean;
  epoch: symbol;
};

/** One selected account view owns exact originals; every restored original is recovery-only. */
export function createInstanceMemberResetSession(input: {
  scope: unknown;
  lifetime: AbortSignal;
  journal: InstanceMemberResetJournal;
  transport: InstanceMemberResetTransport;
  readBatches?: ReadBatches;
}) {
  const parsed = instanceMemberResetRecoveryScopeSchema.safeParse(input.scope);
  if (!parsed.success) throw platformError("invalid_input");
  const scope = parsed.data,
    parent = input.lifetime,
    lifetime = new AbortController(),
    readJournal = input.journal.read.bind(input.journal),
    put = input.journal.put.bind(input.journal),
    observe = input.journal.observe.bind(input.journal),
    redeem = input.transport.redeem.bind(input.transport),
    read = input.transport.recover.bind(input.transport),
    schedule = input.readBatches?.run.bind(input.readBatches),
    pipeline = createMutationPipeline(lifetime.signal),
    entries = new Map<string, Entry>(),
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
            requestId: entry.record.intent.requestId,
            resetId: entry.record.intent.resetId,
            outcome: entry.record.outcome,
            status: entry.status,
            outcomeSaved: entry.outcomeSaved,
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
        value.kind === "redeem" && value.entered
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
    const parsed = platformErrorSchema.safeParse(cause),
      domain = domainErrorCodeSchema.safeParse(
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
    const durable = new Map<string, InstanceMemberResetRecord>();
    for (const raw of readJournal()) {
      guard();
      const record = parseInstanceMemberResetRecord(raw);
      if (JSON.stringify(record.scope) !== JSON.stringify(scope))
        throw platformError("invalid_input");
      const prior = durable.get(record.intent.requestId);
      durable.set(
        record.intent.requestId,
        prior ? mergeInstanceMemberResetRecords(prior, record) : record,
      );
    }
    const captured = new Map<string, Entry>();
    for (const [id, entry] of entries)
      captured.set(id, { ...entry, outcomeSaved: false });
    for (const [id, record] of durable) {
      const prior = captured.get(id),
        merged = prior
          ? mergeInstanceMemberResetRecords(prior.record, record)
          : record;
      captured.set(id, {
        record: merged,
        status: merged.outcome === null ? "uncertain" : "observed",
        outcomeSaved:
          merged.outcome !== null &&
          JSON.stringify(merged.outcome) === JSON.stringify(record.outcome),
        error: null,
      });
    }
    guard();
    entries.clear();
    for (const [id, entry] of captured) entries.set(id, entry);
    recoveryError = [...entries.values()].some(
      (entry) => entry.record.outcome !== null && !entry.outcomeSaved,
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
  function saveOutcome(entry: Entry, value: Operation) {
    try {
      put(entry.record.intent);
      current(value);
      observe(entry.record.intent, entry.record.outcome);
      current(value);
      entry.outcomeSaved = true;
      entry.error = null;
      recoveryError = [...entries.values()].some(
        (item) => item.record.outcome !== null && !item.outcomeSaved,
      );
    } catch {
      current(value);
      entry.outcomeSaved = false;
      recoveryError = true;
      entry.error = safe(null, "retry_later", value.requestId);
    }
  }
  function observed(entry: Entry, outcome: unknown, value: Operation) {
    current(value);
    try {
      entry.record = mergeInstanceMemberResetRecords(entry.record, {
        ...entry.record,
        outcome,
      });
    } catch {
      throw platformError(
        value.kind === "redeem" ? "transport_outcome_unknown" : "retry_later",
        value.requestId,
      );
    }
    if (entry.record.outcome === null)
      throw platformError(
        value.kind === "redeem" ? "transport_outcome_unknown" : "retry_later",
        value.requestId,
      );
    entry.status = "observed";
    saveOutcome(entry, value);
    return entry.record.outcome;
  }
  async function run(
    kind: Operation["kind"],
    requestInput: unknown,
    body: (operation: Operation) => Promise<InstanceMemberResetOutcome>,
    caller?: AbortSignal,
  ) {
    idle();
    if (caller?.aborted) throw platformError("cancelled");
    const id = uuidSchema.safeParse(requestInput);
    if (!id.success) throw platformError("invalid_input");
    const value: Operation = {
      kind,
      requestId: id.data,
      controller: new AbortController(),
      entered: false,
      epoch,
    };
    operation = value;
    const abort = () => value.controller.abort();
    caller?.addEventListener("abort", abort, { once: true });
    let result: InstanceMemberResetOutcome;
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
        kind === "redeem" && value.entered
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
            kind === "redeem" && value.entered
              ? "transport_outcome_unknown"
              : "cancelled",
          ),
          "retry_later",
          value.requestId,
        );
      if (!closed && epoch === value.epoch && operation === value) {
        error = failure;
        const entry = entries.get(value.requestId);
        if (entry) {
          entry.error = failure;
          entry.status =
            entry.record.outcome === null ? "uncertain" : "observed";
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
        kind === "redeem" && value.entered
          ? "transport_outcome_unknown"
          : "cancelled",
        value.requestId,
      );
    return result;
  }
  function clearView() {
    epoch = Symbol();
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
    redeem(requestInput: unknown, options: { signal?: AbortSignal } = {}) {
      let request: ReturnType<typeof parseInstanceMemberResetRedeem>,
        candidate: InstanceMemberResetRecord;
      try {
        request = parseInstanceMemberResetRedeem(requestInput);
        candidate = parseInstanceMemberResetRecord({
          version: 1,
          scope,
          intent: instanceMemberResetIntent(
            request,
            instanceInvitationTokenDigest(request.token),
          ),
          outcome: null,
        });
      } catch (cause) {
        return Promise.reject(safe(cause, "retry_later"));
      }
      return run(
        "redeem",
        request.requestId,
        async (value) => {
          const existing = entries.get(value.requestId);
          if (existing) {
            mergeInstanceMemberResetRecords(existing.record, candidate);
            if (existing.record.outcome !== null)
              return existing.record.outcome;
            throw platformError("transport_outcome_unknown", value.requestId);
          }
          if (
            [...entries.values()].some(
              (entry) =>
                entry.record.intent.resetId === candidate.intent.resetId,
            )
          )
            throw platformError("duplicate_request_mismatch", value.requestId);
          try {
            put(candidate.intent);
            current(value);
          } catch {
            current(value);
            recoveryError = true;
            throw platformError("retry_later", value.requestId);
          }
          const entry: Entry = {
            record: candidate,
            status: "redeeming",
            outcomeSaved: false,
            error: null,
          };
          entries.set(value.requestId, entry);
          return pipeline.executeMutation(
            "instance-member-reset",
            candidate.intent.resetId,
            {
              operation: "instance-member-reset.redeem",
              signal: value.controller.signal,
              optimisticUpdate() {
                current(value);
                publish();
                current(value);
              },
              rollback() {},
              async apiCall({ signal }) {
                current(value);
                const outcome = await interruptible(
                  redeem(request, {
                    signal,
                    dispatched() {
                      current(value);
                      value.entered = true;
                    },
                  }),
                  signal,
                );
                current(value);
                return observed(entry, outcome, value);
              },
            },
          );
        },
        options.signal,
      );
    },
    checkOriginal(
      requestId: unknown,
      token: unknown,
      options: { signal?: AbortSignal } = {},
    ) {
      return run(
        "read",
        requestId,
        async (value) => {
          const entry = entries.get(value.requestId);
          if (!entry) throw platformError("not_found", value.requestId);
          const request = instanceMemberResetRecoveryRequest(
            entry.record,
            token,
            instanceInvitationTokenDigest(token),
          );
          entry.status = "checking";
          entry.error = null;
          publish();
          current(value);
          const inspect = () => {
            current(value);
            const instanceId = entry.record.outcome?.instanceId;
            return read(request, {
              signal: value.controller.signal,
              ...(instanceId === undefined ? {} : { instanceId }),
            });
          };
          const outcome = await interruptible(
            schedule ? schedule(inspect, value.controller.signal) : inspect(),
            value.controller.signal,
          );
          current(value);
          return observed(entry, outcome, value);
        },
        options.signal,
      );
    },
    repairOutcome(requestId: unknown, options: { signal?: AbortSignal } = {}) {
      return run(
        "repair",
        requestId,
        async (value) => {
          const entry = entries.get(value.requestId);
          if (!entry?.record.outcome)
            throw platformError("not_found", value.requestId);
          entry.status = "repairing";
          publish();
          current(value);
          saveOutcome(entry, value);
          entry.status = "observed";
          if (!entry.outcomeSaved)
            throw platformError("retry_later", value.requestId);
          return entry.record.outcome;
        },
        options.signal,
      );
    },
    close,
    dispose,
  });
}
export type InstanceMemberResetSession = ReturnType<
  typeof createInstanceMemberResetSession
>;
