import {
  admissionMembershipMatches,
  hostedConnectionSchema,
  parseInstanceAdmissionRecord,
  sameInstanceAdmissionRecord,
  sessionContextSchema,
  uuidSchema,
  type HostedConnection,
  type InstanceAdmissionRecord,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import type { BrowserAuthEffects, HostedAuth } from "./hosted-auth.js";
import { browserAdmissionIdentity } from "./browser-instance-admission-policy.js";
import { createHostedInstanceAdmission } from "./hosted-instance-admission.js";
import {
  createBrowserInstanceAdmissionJournal,
  type InstanceAdmissionJournal,
} from "./instance-admission-journal.js";
import {
  createInstanceAdmissionSession,
  type InstanceAdmissionSession,
} from "./instance-admission-session.js";

type Owned = {
  journal: InstanceAdmissionJournal;
  session?: InstanceAdmissionSession;
};
type Candidate = {
  userId: string | null;
  record: Readonly<InstanceAdmissionRecord>;
};

/** One selected project owns Auth-scoped joins and receipt cleanup around fresh bootstrap. */
export function createBrowserInstanceAdmission(input: {
  connection: HostedConnection;
  storage: Storage;
  auth: Pick<HostedAuth, "getSnapshot" | "subscribe" | "credentials">;
  fetch: BrowserAuthEffects["fetch"];
}) {
  const parsed = hostedConnectionSchema.safeParse(input.connection);
  if (!parsed.success) throw platformError("invalid_input");
  const connection = Object.freeze(parsed.data),
    storage = input.storage,
    getAuth = input.auth.getSnapshot.bind(input.auth),
    subscribeAuth = input.auth.subscribe.bind(input.auth),
    credentials = input.auth.credentials.bind(input.auth),
    fetch = input.fetch.bind(input);
  let identity: ReturnType<typeof browserAdmissionIdentity> = null;
  let lifetime = new AbortController(),
    closed = false,
    recoveryError = false;
  const owned = new Map<string | null, Owned>();
  function synchronize() {
    if (closed) return null;
    let next: ReturnType<typeof browserAdmissionIdentity>;
    try {
      next = browserAdmissionIdentity(getAuth());
    } catch {
      next = null;
    }
    if (
      identity?.userId !== next?.userId ||
      identity?.sessionId !== next?.sessionId
    ) {
      const retiring = [...owned.values()],
        previous = lifetime;
      owned.clear();
      identity = next;
      lifetime = new AbortController();
      recoveryError = false;
      previous.abort();
      for (const value of retiring) value.session?.dispose();
    }
    return identity;
  }
  function active() {
    if (closed) throw platformError("cancelled");
    const current = synchronize();
    if (current === null) throw platformError("retry_later");
    return current;
  }
  function storageFor(userId: string | null) {
    const current = active();
    if (userId !== null && userId !== current.userId)
      throw platformError("unauthenticated");
    let value = owned.get(userId);
    if (!value) {
      value = {
        journal: createBrowserInstanceAdmissionJournal(
          storage,
          connection,
          userId,
        ),
      };
      owned.set(userId, value);
    }
    return value;
  }
  function sessionFor(userId: string | null) {
    const current = active(),
      value = storageFor(userId);
    if (!value.session) {
      const auth =
        userId === null
          ? null
          : current.userId === userId && current.sessionId !== null
            ? { userId, sessionId: current.sessionId, credentials }
            : null;
      if (userId !== null && auth === null)
        throw platformError("unauthenticated");
      value.session = createInstanceAdmissionSession({
        connection,
        userId,
        lifetime: lifetime.signal,
        journal: value.journal,
        transport: createHostedInstanceAdmission({
          connection,
          lifetime: lifetime.signal,
          auth,
          fetch,
        }),
      });
    }
    return value.session;
  }
  function currentScope(
    signal: AbortSignal,
    userId: string,
    sessionId: string,
  ) {
    const current = synchronize();
    return (
      !closed &&
      signal === lifetime.signal &&
      !signal.aborted &&
      current?.userId === userId &&
      current.sessionId === sessionId
    );
  }
  function prepareBootstrap(expected: { userId: string; sessionId: string }) {
    const current = active();
    const { userId, sessionId } = expected;
    if (current.userId !== userId || current.sessionId !== sessionId)
      throw platformError("cancelled");
    const signal = lifetime.signal,
      candidates: Candidate[] = [];
    recoveryError = false;
    try {
      for (const scope of [null, userId]) {
        const journal = storageFor(scope).journal;
        for (const raw of journal.read()) {
          if (!currentScope(signal, userId, sessionId)) return () => {};
          const record = parseInstanceAdmissionRecord(raw);
          if (record.receipt !== null && record.receipt.actorId === userId)
            candidates.push({ userId: scope, record });
        }
      }
    } catch {
      if (currentScope(signal, userId, sessionId)) recoveryError = true;
      return () => {};
    }
    // Capture precedes the NEW bootstrap owner's initial read. Later receipts wait for a new generation.
    return (contextInput: unknown) => {
      if (!currentScope(signal, userId, sessionId)) return;
      const context = sessionContextSchema.safeParse(contextInput);
      if (
        !context.success ||
        context.data.userId !== userId ||
        context.data.connectionId !== connection.id ||
        context.data.mode !== "hosted"
      ) {
        recoveryError = true;
        return;
      }
      const proof = {
        projectReference: connection.projectReference,
        context: Object.freeze(context.data),
      };
      recoveryError = false;
      for (let index = candidates.length - 1; index >= 0; index -= 1) {
        const candidate = candidates[index]!;
        if (!admissionMembershipMatches(candidate.record, proof)) continue;
        try {
          const value = storageFor(candidate.userId);
          const records = value.journal
            .read()
            .map(parseInstanceAdmissionRecord);
          if (!currentScope(signal, userId, sessionId)) return;
          const latest = records.find(
            (record) =>
              record.intent.requestId === candidate.record.intent.requestId,
          );
          if (latest && !sameInstanceAdmissionRecord(candidate.record, latest))
            throw platformError("invalid_input");
          if (latest) {
            const session = sessionFor(candidate.userId);
            if (session.recover().recoveryError)
              throw platformError("retry_later");
            if (!currentScope(signal, userId, sessionId)) return;
            session.confirmMembership(candidate.record.intent.requestId, proof);
          } else if (
            value.session
              ?.getSnapshot()
              .pending.some(
                (entry) =>
                  entry.requestId === candidate.record.intent.requestId &&
                  entry.receipt !== null,
              )
          ) {
            value.session.confirmMembership(
              candidate.record.intent.requestId,
              proof,
            );
          }
          if (!currentScope(signal, userId, sessionId)) return;
          candidates.splice(index, 1);
        } catch {
          if (!currentScope(signal, userId, sessionId)) return;
          recoveryError = true;
        }
      }
    };
  }
  synchronize();
  const stopAuth = subscribeAuth(synchronize);
  return Object.freeze({
    current() {
      const current = active();
      return sessionFor(current.userId);
    },
    prepareBootstrap,
    getRecoveryError: () => recoveryError,
    requireAccepted(requestInput: unknown) {
      const current = active(),
        request = uuidSchema.safeParse(requestInput);
      if (!request.success) throw platformError("invalid_input");
      if (current.userId === null || current.sessionId === null)
        throw platformError("unauthenticated");
      const { userId, sessionId } = current,
        signal = lifetime.signal;
      let accepted = false;
      try {
        for (const scope of [null, userId]) {
          for (const raw of storageFor(scope).journal.read()) {
            const record = parseInstanceAdmissionRecord(raw);
            if (
              record.intent.requestId === request.data &&
              record.receipt?.actorId === userId
            )
              accepted = true;
          }
        }
      } catch {
        if (currentScope(signal, userId, sessionId)) recoveryError = true;
        throw platformError("retry_later");
      }
      if (!currentScope(signal, userId, sessionId))
        throw platformError("cancelled");
      if (!accepted) throw platformError("invalid_input");
    },
    dispose() {
      if (closed) return;
      closed = true;
      stopAuth();
      lifetime.abort();
      for (const value of owned.values()) value.session?.dispose();
      owned.clear();
      identity = null;
      recoveryError = false;
    },
  });
}
export type BrowserInstanceAdmission = ReturnType<
  typeof createBrowserInstanceAdmission
>;
