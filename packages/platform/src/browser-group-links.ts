import {
  hostedInvitationLinkSchema,
  instanceAdmissionReceiptSchema,
  type HostedInvitationLink,
  type InstanceAdmissionReceipt,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";

type LinkState = Readonly<{
  incoming: string | null;
  invitation: Readonly<HostedInvitationLink> | null;
  accepted: Readonly<InstanceAdmissionReceipt> | null;
}>;

/** Transient invitation material survives Auth screen remounts, never browser storage. */
export function createBrowserGroupLinks(incoming: string | null = null) {
  let state: LinkState = Object.freeze({
    incoming,
    invitation: null,
    accepted: null,
  });
  let closed = false;
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  function publish(next: LinkState) {
    state = Object.freeze(next);
    events.dispatchEvent(new Event("change"));
  }
  function active() {
    if (closed) throw platformError("cancelled");
  }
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
    clearIncoming() {
      if (closed || state.incoming === null) return;
      publish({ ...state, incoming: null });
    },
    begin(value: unknown) {
      active();
      const parsed = hostedInvitationLinkSchema.safeParse(value);
      if (!parsed.success) throw platformError("invalid_input");
      const invitation = Object.freeze({
        ...parsed.data,
        connection: Object.freeze(parsed.data.connection),
      });
      publish({ incoming: null, invitation, accepted: null });
      return invitation;
    },
    accept(expected: Readonly<HostedInvitationLink>, value: unknown) {
      active();
      if (state.invitation !== expected) throw platformError("cancelled");
      const parsed = instanceAdmissionReceiptSchema.safeParse(value);
      if (!parsed.success || parsed.data.invitationId !== expected.invitationId)
        throw platformError("invalid_input");
      publish({ ...state, accepted: Object.freeze(parsed.data) });
    },
    clear() {
      if (closed) return;
      if (
        state.incoming === null &&
        state.invitation === null &&
        state.accepted === null
      )
        return;
      publish({ incoming: null, invitation: null, accepted: null });
    },
    dispose() {
      if (closed) return;
      closed = true;
      publish({ incoming: null, invitation: null, accepted: null });
      for (const listener of listeners)
        events.removeEventListener("change", listener);
      listeners.clear();
    },
  });
}
export type BrowserGroupLinks = ReturnType<typeof createBrowserGroupLinks>;

/** Clear supported fragments before asynchronous startup, including malformed invitation content. */
export function captureBrowserGroupLinks(input: {
  location: { readonly href: string; readonly hash: string };
  history: { replaceState(data: null, unused: string, url: string): void };
}) {
  const hash = input.location.hash;
  if (!hash.startsWith("#join=") && !hash.startsWith("#connect="))
    return createBrowserGroupLinks();
  const incoming = input.location.href;
  try {
    input.history.replaceState(null, "", "/groups");
  } catch {
    throw platformError("retry_later");
  }
  return createBrowserGroupLinks(incoming);
}
