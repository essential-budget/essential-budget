import {
  connectionLink,
  hostedConnectionSchema,
  hostedInvitationLink,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
} from "@essential-budget/core/errors";
import type { BrowserInstanceInvitationSession } from "./browser-instance-invitation-session.js";
import { interruptible } from "./async-request.js";

export type InvitationClipboard = { writeText(value: string): Promise<void> };

/** Explicit transient delivery. Clipboard contents are never read, retained or cleared here. */
export function createBrowserInvitationDelivery(input: {
  connection: unknown;
  appOrigin: string;
  owner: Pick<BrowserInstanceInvitationSession, "linkMaterial">;
  lifetime: AbortSignal;
  clipboard?: InvitationClipboard | undefined;
  now(): string;
}) {
  const parsed = hostedConnectionSchema.safeParse(input.connection);
  if (!parsed.success) throw platformError("invalid_input");
  const connection = Object.freeze(parsed.data),
    appOrigin = input.appOrigin;
  try {
    connectionLink(connection, appOrigin);
  } catch {
    throw platformError("invalid_input");
  }
  const material = input.owner.linkMaterial.bind(input.owner),
    write = input.clipboard?.writeText.bind(input.clipboard),
    now = input.now.bind(input),
    lifetime = input.lifetime;
  function active() {
    if (lifetime.aborted) throw platformError("cancelled");
  }
  function read(requestId: unknown) {
    try {
      active();
      const value = material(requestId, now());
      active();
      const link = hostedInvitationLink(
        { version: 1, connection, ...value },
        appOrigin,
      );
      active();
      return link;
    } catch (error) {
      active();
      const checked = platformErrorSchema.safeParse(error);
      throw platformError(
        checked.success ? checked.data.code : "invalid_input",
      );
    }
  }
  let copying = false;
  return Object.freeze({
    available: write !== undefined,
    read,
    async copy(requestId: unknown) {
      active();
      if (!write) throw platformError("capability_unavailable");
      if (copying) throw platformError("retry_later");
      copying = true;
      const controller = new AbortController();
      const abort = () => controller.abort();
      lifetime.addEventListener("abort", abort, { once: true });
      if (lifetime.aborted) abort();
      const timer = setTimeout(abort, 10000);
      try {
        const link = read(requestId);
        await interruptible(write(link), controller.signal);
        // A completed native write cannot be recalled. Only confirm success while
        // the exact material is still authorized; never issue a replacement write.
        if (read(requestId) !== link) throw platformError("cancelled");
      } catch (error) {
        if (lifetime.aborted) throw platformError("cancelled");
        if (controller.signal.aborted) throw platformError("retry_later");
        const checked = platformErrorSchema.safeParse(error);
        throw platformError(
          checked.success ? checked.data.code : "capability_unavailable",
        );
      } finally {
        clearTimeout(timer);
        lifetime.removeEventListener("abort", abort);
        controller.abort();
        copying = false;
      }
    },
  });
}
