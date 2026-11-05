import type { ConnectionContext, SessionContext } from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import {
  backupDownloadLeaseRequestSchema,
  requireBackupDownloadLease,
  requireBackupDownloadRenewal,
  type BackupDownloadLeaseRequest,
  type BackupDownloadReady,
} from "@essential-budget/core/backup-download-lease";
import type { AdapterScope } from "./adapter-scope.js";
import type {
  BackupDownloadLeaseCapability,
  CapabilityOptions,
} from "./capability-contracts.js";
import { createRenewingDataSession } from "./renewing-data-session.js";

export interface HeldBackupDownload {
  readonly lease: Readonly<Omit<BackupDownloadReady, "material" | "root">> & {
    readonly material: Readonly<BackupDownloadReady["material"]>;
    readonly root: Readonly<BackupDownloadReady["root"]>;
  };
  readonly signal: AbortSignal;
  assertActive(): void;
}

/** Keep a captured generation alive while one cancellable export consumes it. */
export function createBackupDownloadSession(input: {
  connection: ConnectionContext;
  scope: AdapterScope;
  leases: BackupDownloadLeaseCapability;
}) {
  async function call(
    context: SessionContext,
    request: BackupDownloadLeaseRequest,
    signal: AbortSignal,
  ) {
    return requireBackupDownloadLease(
      request,
      await input.leases.lease(context, request, { signal }),
    );
  }
  const session = createRenewingDataSession({
    ...input,
    renewalMs: 45000,
    validForMs: 119000,
    parseRequest(value: unknown) {
      const parsed = backupDownloadLeaseRequestSchema.safeParse(value);
      if (!parsed.success || parsed.data.operation !== "begin")
        throw platformError("invalid_input");
      return parsed.data;
    },
    async begin(context, request, signal) {
      const begun = await call(context, request, signal);
      if (begun.state !== "download-ready")
        throw platformError("file_unavailable");
      return begun;
    },
    async renew(
      context,
      admitted: BackupDownloadReady,
      previous: BackupDownloadReady | undefined,
      signal,
    ) {
      const reply = await call(
        context,
        { operation: "renew", downloadId: admitted.downloadId },
        signal,
      );
      if (reply.state !== "download-ready")
        throw platformError("file_unavailable");
      return requireBackupDownloadRenewal(previous ?? admitted, reply);
    },
    async release(context, admitted, previous, signal) {
      const held = previous ?? admitted;
      const reply = await call(
        context,
        { operation: "release", downloadId: held.downloadId },
        signal,
      );
      return reply.state === "download-ended" &&
        reply.requestId === held.requestId
        ? "confirmed"
        : "unconfirmed";
    },
    capture(held) {
      return Object.freeze({
        ...held,
        material: Object.freeze({ ...held.material }),
        root: Object.freeze({ ...held.root }),
      });
    },
  });
  return {
    run<T>(
      context: SessionContext,
      value: unknown,
      work: (held: HeldBackupDownload) => Promise<T>,
      options: CapabilityOptions = {},
    ) {
      return session.run(
        context,
        value,
        (held) =>
          work({
            lease: held.value,
            signal: held.signal,
            assertActive: held.assertActive,
          }),
        options,
      );
    },
  };
}
