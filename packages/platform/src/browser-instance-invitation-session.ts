import {
  countSchema,
  hostedConnectionSchema,
  sessionContextSchema,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import { DomainError } from "@essential-budget/core/primitives";
import { instanceInvitationEmailChoiceSchema } from "@essential-budget/core/instance-invitation-email";
import { createHostedInstanceInvitationEmail } from "./hosted-instance-invitation-email.js";
import { createBrowserInstanceInvitationEmailJournal } from "./instance-invitation-email-journal.js";
import { createInstanceInvitationEmailSession } from "./instance-invitation-email-session.js";
import { createHostedInstanceEmailConfiguration } from "./hosted-instance-email-configuration.js";
import { createBrowserInstanceEmailConfigurationJournal } from "./instance-email-configuration-journal.js";
import { createInstanceEmailConfigurationSession } from "./instance-email-configuration-session.js";
import type { DataAdapter } from "./data-adapter.js";
import type { ReadBatches } from "./read-batches.js";
import { createInstanceInvitationSession } from "./instance-invitation-session.js";
import { createBrowserInstanceInvitationJournal } from "./instance-invitation-journal.js";
import { createBrowserInstanceInvitationTokens } from "./browser-instance-invitation-tokens.js";

/** Lazy administration belongs to one authenticated administrator lifetime. */
export function createBrowserInstanceInvitationSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  projectReference: string;
  storage: Storage;
  data: Pick<
    DataAdapter,
    "readInstanceInvitations" | "mutateInstanceInvitation"
  >;
  readBatches: ReadBatches;
  tokens?: { generate(signal: AbortSignal): unknown };
  email?: Pick<
    Parameters<typeof createHostedInstanceInvitationEmail>[0],
    "connection" | "sessionId" | "credentials" | "fetch"
  > & { now(): string };
  invalidated(error: PlatformError): void;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const emailConfiguration = input.email;
  if (emailConfiguration) {
    const selected = hostedConnectionSchema.safeParse(
      emailConfiguration.connection,
    );
    if (
      !selected.success ||
      selected.data.projectReference !== input.projectReference ||
      selected.data.id !== context.connectionId
    )
      throw platformError("invalid_input");
  }
  const parent = input.lifetime,
    lifetime = new AbortController(),
    invalidated = input.invalidated.bind(input);
  if (parent.aborted) lifetime.abort();
  let closed = false,
    observed = false;
  const email = emailConfiguration
    ? createInstanceInvitationEmailSession({
        scope: {
          projectReference: input.projectReference,
          instanceId: context.instanceId,
          actorId: context.userId,
        },
        lifetime: lifetime.signal,
        journal: createBrowserInstanceInvitationEmailJournal(input.storage, {
          projectReference: input.projectReference,
          instanceId: context.instanceId,
          actorId: context.userId,
        }),
        transport: createHostedInstanceInvitationEmail({
          connection: emailConfiguration.connection,
          context,
          sessionId: emailConfiguration.sessionId,
          lifetime: lifetime.signal,
          credentials: emailConfiguration.credentials.bind(emailConfiguration),
          fetch: emailConfiguration.fetch.bind(emailConfiguration),
        }),
        readBatches: input.readBatches,
        invalidated: retire,
      })
    : undefined;
  const emailSettings = emailConfiguration
    ? createInstanceEmailConfigurationSession({
        scope: {
          projectReference: input.projectReference,
          instanceId: context.instanceId,
          actorId: context.userId,
        },
        lifetime: lifetime.signal,
        journal: createBrowserInstanceEmailConfigurationJournal(input.storage, {
          projectReference: input.projectReference,
          instanceId: context.instanceId,
          actorId: context.userId,
        }),
        transport: createHostedInstanceEmailConfiguration({
          connection: emailConfiguration.connection,
          context,
          sessionId: emailConfiguration.sessionId,
          lifetime: lifetime.signal,
          credentials: emailConfiguration.credentials.bind(emailConfiguration),
          fetch: emailConfiguration.fetch.bind(emailConfiguration),
        }),
        readBatches: input.readBatches,
        invalidated: retire,
      })
    : undefined;
  const now = emailConfiguration?.now.bind(emailConfiguration);
  const owner = createInstanceInvitationSession({
    context,
    lifetime: lifetime.signal,
    data: input.data,
    readBatches: input.readBatches,
    journal: createBrowserInstanceInvitationJournal(
      input.storage,
      input.projectReference,
      context,
    ),
    tokens: input.tokens ?? createBrowserInstanceInvitationTokens(),
  });
  function retire(failure: PlatformError) {
    if (closed) return;
    dispose();
    invalidated(failure);
  }
  const stop = owner.subscribe(() => {
    const state = owner.getSnapshot();
    if (closed) return;
    // Explicit recovery also reconciles a current view without an initial refresh.
    if (state.status === "ready") observed = true;
    if (state.status !== "denied") return;
    const failure = state.readError ?? platformError("denied");
    retire(failure);
  });
  function dispose() {
    if (closed) return;
    closed = true;
    observed = false;
    parent.removeEventListener("abort", dispose);
    stop();
    lifetime.abort();
    email?.dispose();
    emailSettings?.dispose();
    owner.dispose();
  }
  parent.addEventListener("abort", dispose, { once: true });
  if (parent.aborted) dispose();
  return Object.freeze({
    getSnapshot: owner.getSnapshot,
    subscribe: owner.subscribe,
    recover() {
      const result = owner.recover();
      email?.recover();
      emailSettings?.recover();
      return result;
    },
    ...(email && now
      ? {
          email: Object.freeze({
            getSnapshot: email.getSnapshot,
            subscribe: email.subscribe,
            recover: email.recover,
            checkOriginal: email.checkOriginal,
            async send(value: unknown, options: { signal?: AbortSignal } = {}) {
              if (closed || lifetime.signal.aborted || options.signal?.aborted)
                throw platformError("cancelled");
              try {
                const choice =
                  instanceInvitationEmailChoiceSchema.safeParse(value);
                if (!choice.success) throw platformError("invalid_input");
                const material = owner.linkMaterial(
                  choice.data.issueRequestId,
                  now(),
                );
                const issued = owner
                  .getSnapshot()
                  .outcomes.find(
                    (outcome) =>
                      outcome.requestId === choice.data.issueRequestId,
                  )?.receipt;
                if (
                  !issued ||
                  issued.command !== "instance-invitation.issue" ||
                  issued.invitationId !== material.invitationId
                )
                  throw platformError("not_found");
                return email.send(
                  {
                    command: "instance-invitation.email",
                    requestId: choice.data.requestId,
                    invitationId: material.invitationId,
                    expectedVersion: issued.invitationVersion,
                    recipient: choice.data.recipient,
                    language: choice.data.language,
                    token: material.token,
                  },
                  options,
                );
              } catch (error) {
                const failure = platformErrorSchema.safeParse(error);
                throw platformError(
                  failure.success
                    ? failure.data.code
                    : error instanceof DomainError
                      ? error.code
                      : "invalid_input",
                );
              }
            },
          }),
        }
      : {}),
    ...(emailSettings ? { emailConfiguration: emailSettings } : {}),
    issue: owner.issue,
    revoke: owner.revoke,
    retry: owner.retry,
    linkMaterial: owner.linkMaterial,
    loadMore: owner.loadMore,
    refresh(revision = 0) {
      if (closed) return Promise.reject(platformError("cancelled"));
      const parsed = countSchema.safeParse(revision);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      observed = true;
      return owner.refresh(parsed.data);
    },
    refreshObserved(revision = 0) {
      if (closed) return Promise.reject(platformError("cancelled"));
      const parsed = countSchema.safeParse(revision);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return observed
        ? owner.refresh(parsed.data).then(() => {})
        : Promise.resolve();
    },
    close() {
      if (closed) return;
      observed = false;
      email?.close();
      emailSettings?.close();
      owner.close();
    },
    dispose,
  });
}
export type BrowserInstanceInvitationSession = ReturnType<
  typeof createBrowserInstanceInvitationSession
>;
