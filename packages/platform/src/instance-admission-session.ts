import { z } from "zod";
import {
  acceptedInstanceAdmissionRecord,
  admissionMembershipMatches,
  blocksFreshInstanceAdmission,
  hostedConnectionSchema,
  instanceAdmissionIntent,
  instanceAdmissionRecoveryRequest,
  instanceAdmissionRecoverySummary,
  parseInstanceAdmissionRecord,
  parseInstanceAdmissionRequest,
  sameInstanceAdmissionIntent,
  sameInstanceAdmissionRecord,
  uuidSchema,
  type HostedConnection,
  type InstanceAdmissionReceipt,
  type InstanceAdmissionRecord,
} from "@essential-budget/core";
import {
  DomainError,
  type DomainErrorCode,
} from "@essential-budget/core/primitives";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import { instanceInvitationTokenDigest } from "./instance-invitation-digest.js";
import type { InstanceAdmissionJournal } from "./instance-admission-journal.js";
import type { InstanceAdmissionTransport } from "./hosted-instance-admission.js";
import { createMutationPipeline } from "./mutation-pipeline.js";

type Entry = {
  record: Readonly<InstanceAdmissionRecord>;
  status: "prepared" | "saving" | "uncertain" | "accepted";
  receiptSaved: boolean;
  error: PlatformError | null;
};

/** Own original join intent and committed receipt recovery for one selected account lifetime. */
export function createInstanceAdmissionSession(input: {
  connection: HostedConnection;
  userId: string | null;
  lifetime: AbortSignal;
  journal: InstanceAdmissionJournal;
  transport: InstanceAdmissionTransport;
}) {
  const selected = hostedConnectionSchema.safeParse(input.connection),
    user = uuidSchema.nullable().safeParse(input.userId);
  if (!selected.success || !user.success) throw platformError("invalid_input");
  const connection = Object.freeze(selected.data),
    userId = user.data;
  const parent = input.lifetime,
    lifetime = new AbortController();
  const read = input.journal.read.bind(input.journal),
    put = input.journal.put.bind(input.journal),
    accept = input.journal.accept.bind(input.journal),
    remove = input.journal.remove.bind(input.journal),
    execute = input.transport.execute.bind(input.transport);
  const pipeline = createMutationPipeline(lifetime.signal);
  const entries = new Map<string, Entry>();
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  let closed = false,
    busy = false,
    recovering = false,
    recoveryError = false;
  let error: PlatformError | null = null;
  function snapshot() {
    return Object.freeze({
      status: closed ? ("closed" as const) : ("ready" as const),
      busy,
      recoveryError,
      error,
      pending: Object.freeze(
        [...entries.values()].map((entry) =>
          Object.freeze({
            ...instanceAdmissionRecoverySummary(entry.record),
            status: entry.status,
            receipt: entry.record.receipt,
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
    if (closed) throw platformError("cancelled");
  }
  function idle() {
    active();
    if (busy || recovering) throw platformError("retry_later");
  }
  function readRecovery() {
    const captured = new Map<string, Readonly<InstanceAdmissionRecord>>();
    for (const raw of read()) {
      active();
      const record = parseInstanceAdmissionRecord(raw),
        intent = record.intent;
      if (
        intent.connectionId !== connection.id ||
        intent.projectReference !== connection.projectReference ||
        (intent.kind === "create-account"
          ? userId !== null
          : intent.userId !== userId)
      )
        throw platformError("invalid_input");
      const duplicate = captured.get(intent.requestId),
        prior = entries.get(intent.requestId)?.record;
      if (
        (duplicate && !sameInstanceAdmissionRecord(duplicate, record)) ||
        (prior &&
          (!sameInstanceAdmissionIntent(prior.intent, intent) ||
            (prior.receipt !== null &&
              record.receipt !== null &&
              !sameInstanceAdmissionRecord(prior, record))))
      )
        throw platformError("invalid_input");
      captured.set(intent.requestId, record);
    }
    active();
    for (const [requestId, record] of captured) {
      const existing = entries.get(requestId);
      if (!existing)
        entries.set(requestId, {
          record,
          status: record.receipt === null ? "uncertain" : "accepted",
          receiptSaved: record.receipt !== null,
          error: null,
        });
      else if (record.receipt !== null) {
        existing.record = record;
        existing.status = "accepted";
        existing.receiptSaved = true;
        existing.error = null;
      }
    }
    recoveryError = false;
    error = null;
  }
  function recover() {
    idle();
    recovering = true;
    try {
      readRecovery();
    } catch {
      if (!closed) {
        recoveryError = true;
        error = platformError("retry_later");
      }
    } finally {
      recovering = false;
      if (!closed) publish();
    }
    return state;
  }
  function saveReceipt(entry: Entry) {
    try {
      put(entry.record.intent);
      active();
      accept(entry.record.intent, entry.record.receipt);
      active();
      entry.receiptSaved = true;
      entry.error = null;
    } catch {
      if (!closed) {
        entry.receiptSaved = false;
        recoveryError = true;
        entry.error = platformError(
          "retry_later",
          entry.record.intent.requestId,
        );
      }
    }
  }
  async function join(
    value: unknown,
    options: { signal?: AbortSignal } = {},
  ): Promise<Readonly<InstanceAdmissionReceipt>> {
    const callerSignal = options.signal;
    idle();
    if (callerSignal?.aborted) throw platformError("cancelled");
    busy = true;
    error = null;
    let entry: Entry | undefined,
      requestId: string | undefined,
      dispatched = false;
    try {
      const request = parseInstanceAdmissionRequest(value);
      requestId = request.requestId;
      const intent = instanceAdmissionIntent(
        request,
        connection,
        instanceInvitationTokenDigest(request.token),
        userId,
      );
      try {
        readRecovery();
      } catch {
        if (!closed) recoveryError = true;
        throw platformError("retry_later");
      }
      active();
      const prior = entries.get(requestId);
      if (prior && !sameInstanceAdmissionIntent(prior.record.intent, intent))
        throw platformError("duplicate_request_mismatch");
      if (
        !prior &&
        blocksFreshInstanceAdmission(
          intent,
          [...entries.values()].map((entry) => entry.record),
        )
      )
        throw platformError("retry_later");
      entry = prior ?? {
        record: parseInstanceAdmissionRecord(intent),
        status: "prepared",
        receiptSaved: false,
        error: null,
      };
      entries.set(requestId, entry);
      try {
        put(intent);
        active();
      } catch {
        if (!closed) recoveryError = true;
        throw platformError("retry_later");
      }
      if (entry.record.receipt !== null) {
        saveReceipt(entry);
        active();
        return entry.record.receipt;
      }
      const writing = entry;
      return await pipeline.executeMutation(
        "instance-admission",
        connection.id,
        {
          operation: "join",
          optimisticUpdate() {
            writing.status = "saving";
            writing.error = null;
            publish();
          },
          rollback() {
            writing.status = "uncertain";
          },
          ...(callerSignal ? { signal: callerSignal } : {}),
          async apiCall({ signal }) {
            active();
            const receipt = await execute(request, {
              signal,
              dispatched() {
                active();
                dispatched = true;
              },
            });
            active();
            if (signal.aborted)
              throw platformError("transport_outcome_unknown");
            let accepted: ReturnType<typeof acceptedInstanceAdmissionRecord>;
            try {
              accepted = acceptedInstanceAdmissionRecord(intent, receipt);
            } catch {
              throw platformError("transport_outcome_unknown");
            }
            writing.record = accepted;
            writing.status = "accepted";
            saveReceipt(writing);
            active();
            // The committed result remains success even if local receipt persistence needs retry.
            return accepted.receipt;
          },
        },
      );
    } catch (cause) {
      const parsed = platformErrorSchema.safeParse(cause);
      let code: DomainErrorCode = dispatched
        ? "transport_outcome_unknown"
        : "retry_later";
      if (closed) code = dispatched ? "transport_outcome_unknown" : "cancelled";
      else if (parsed.success) code = parsed.data.code;
      else if (cause instanceof DomainError) code = cause.code;
      const failure = platformError(code, requestId);
      if (!closed) {
        error = failure;
        if (entry && entry.record.receipt === null) {
          entry.status = dispatched
            ? "uncertain"
            : entry.status === "saving"
              ? "prepared"
              : entry.status;
          entry.error = failure;
        }
      }
      throw failure;
    } finally {
      busy = false;
      if (!closed) publish();
    }
  }
  async function retry(
    requestInput: unknown,
    material?: unknown,
    options: { signal?: AbortSignal } = {},
  ) {
    const callerSignal = options.signal;
    idle();
    if (callerSignal?.aborted) throw platformError("cancelled");
    const id = uuidSchema.safeParse(requestInput);
    if (!id.success) throw platformError("invalid_input");
    recover();
    active();
    if (recoveryError) throw platformError("retry_later");
    const entry = entries.get(id.data);
    if (!entry) throw platformError("invalid_input");
    if (entry.record.receipt !== null) {
      busy = true;
      try {
        saveReceipt(entry);
        active();
        return entry.record.receipt;
      } finally {
        busy = false;
        if (!closed) publish();
      }
    }
    const transient = z.object({ token: z.string() }).safeParse(material);
    if (!transient.success) throw platformError("invalid_input");
    let request: ReturnType<typeof instanceAdmissionRecoveryRequest>;
    try {
      request = instanceAdmissionRecoveryRequest(
        entry.record.intent,
        material,
        instanceInvitationTokenDigest(transient.data.token),
      );
    } catch {
      throw platformError("invalid_input");
    }
    return join(request, callerSignal ? { signal: callerSignal } : {});
  }
  function confirmMembership(requestInput: unknown, proof: unknown) {
    idle();
    const id = uuidSchema.safeParse(requestInput);
    if (!id.success) throw platformError("invalid_input");
    const entry = entries.get(id.data);
    if (!entry || !admissionMembershipMatches(entry.record, proof))
      throw platformError("invalid_input");
    busy = true;
    try {
      remove(id.data);
      active();
      entries.delete(id.data);
      error = null;
      recoveryError = false;
    } catch {
      if (!closed) recoveryError = true;
      throw platformError(closed ? "cancelled" : "retry_later");
    } finally {
      busy = false;
      if (!closed) publish();
    }
  }
  function dispose() {
    if (closed) return;
    closed = true;
    parent.removeEventListener("abort", dispose);
    lifetime.abort();
    entries.clear();
    busy = false;
    error = null;
    recoveryError = false;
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
    join,
    retry,
    confirmMembership,
    dispose,
  });
}
export type InstanceAdmissionSession = ReturnType<
  typeof createInstanceAdmissionSession
>;
