import {
  hostedConnectionSchema,
  type HostedConnection,
} from "@essential-budget/core/hosted-connection";
import { platformError } from "@essential-budget/core/errors";
import type { HostedAuth } from "./hosted-auth.js";
import { browserAdmissionIdentity } from "./browser-instance-admission-policy.js";
import { createHostedInstanceMemberReset } from "./hosted-instance-member-reset.js";
import { createBrowserInstanceMemberResetJournal } from "./instance-member-reset-journal.js";
import {
  createInstanceMemberResetSession,
  type InstanceMemberResetSession,
} from "./instance-member-reset-session.js";
import type { ReadBatches } from "./read-batches.js";

/** One selected connection owns separate signed-out/account reset histories and transient views. */
export function createBrowserInstanceMemberResetRedemption(input: {
  connection: HostedConnection;
  storage: Storage;
  auth: Pick<HostedAuth, "getSnapshot" | "subscribe">;
  fetch: Parameters<typeof createHostedInstanceMemberReset>[0]["fetch"];
  readBatches?: ReadBatches;
}) {
  const parsed = hostedConnectionSchema.safeParse(input.connection);
  if (!parsed.success) throw platformError("invalid_input");
  const connection = Object.freeze(parsed.data),
    storage = input.storage,
    getAuth = input.auth.getSnapshot.bind(input.auth),
    subscribeAuth = input.auth.subscribe.bind(input.auth),
    fetch = input.fetch.bind(input),
    readBatches = input.readBatches;
  let identity: ReturnType<typeof browserAdmissionIdentity> = null,
    lifetime = new AbortController(),
    owner: InstanceMemberResetSession | undefined,
    closed = false,
    retiring = false,
    resynchronize = false;
  function synchronize() {
    if (closed) return;
    if (retiring) {
      resynchronize = true;
      return;
    }
    do {
      resynchronize = false;
      let next: ReturnType<typeof browserAdmissionIdentity>;
      try {
        next = browserAdmissionIdentity(getAuth());
      } catch {
        next = null;
      }
      if (closed || retiring) return;
      if (
        identity?.userId === next?.userId &&
        identity?.sessionId === next?.sessionId
      )
        return;
      const prior = owner,
        previous = lifetime;
      owner = undefined;
      identity = next;
      lifetime = new AbortController();
      retiring = true;
      try {
        previous.abort();
        prior?.dispose();
      } finally {
        retiring = false;
      }
      if (closed) return;
      // Only a real Auth notification can request another observation during retirement.
    } while (resynchronize);
  }
  function active() {
    if (closed || retiring) throw platformError("cancelled");
    synchronize();
    if (closed || retiring) throw platformError("cancelled");
    if (identity === null) throw platformError("retry_later");
    return identity;
  }
  synchronize();
  const stopAuth = subscribeAuth(synchronize);
  return Object.freeze({
    current() {
      const current = active();
      if (!owner) {
        const scope = {
          projectReference: connection.projectReference,
          connectionId: connection.id,
          userId: current.userId,
        };
        owner = createInstanceMemberResetSession({
          scope,
          lifetime: lifetime.signal,
          journal: createBrowserInstanceMemberResetJournal(storage, scope),
          transport: createHostedInstanceMemberReset({
            connection,
            lifetime: lifetime.signal,
            fetch,
          }),
          ...(readBatches ? { readBatches } : {}),
        });
      }
      return owner;
    },
    dispose() {
      if (closed) return;
      closed = true;
      const prior = owner;
      owner = undefined;
      identity = null;
      stopAuth();
      lifetime.abort();
      prior?.dispose();
    },
  });
}
export type BrowserInstanceMemberResetRedemption = ReturnType<
  typeof createBrowserInstanceMemberResetRedemption
>;
