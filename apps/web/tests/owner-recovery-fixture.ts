import { vi } from "vitest";
import {
  createBrowserInstanceOwnerRecoveryView,
  parseInstanceOwnerRecoveryLookupResult,
  parseInstanceOwnerRecoveryRequest,
  parseInstanceOwnerRecoveryReceipt,
  instanceInvitationTokenDigest,
  platformError,
} from "@essential-budget/platform";
import { joinMemoryStorage, joinConnection } from "./group-join-fixture.js";
import { resetId as id } from "./group-member-reset-fixture.js";
export { joinConnection as ownerConnection } from "./group-join-fixture.js";
export function ownerRecoveryFixture() {
  const memory = joinMemoryStorage(),
    lifetime = new AbortController();
  const target = {
    userId: id(1),
    userVersion: 2,
    membershipVersion: 1,
    email: "owner@example.test",
  };
  const scope = {
    projectReference: joinConnection.projectReference,
    connectionId: joinConnection.id,
  };
  type Transport = Parameters<
    typeof createBrowserInstanceOwnerRecoveryView
  >[0]["transport"];
  const server = {
    lost: false,
    status: "found" as "found" | "not-found" | "ambiguous" | "ineligible",
  };
  const receipts = new Map<
    string,
    ReturnType<typeof parseInstanceOwnerRecoveryReceipt>
  >();
  const lookup = vi.fn<Transport["lookup"]>(async (raw) => {
    const request = parseInstanceOwnerRecoveryRequest(
      raw,
      scope.projectReference,
    );
    if (request.command !== "instance-owner-recovery.lookup")
      throw platformError("invalid_input");
    return parseInstanceOwnerRecoveryLookupResult({
      command: request.command,
      projectReference: request.projectReference,
      requestId: request.requestId,
      instanceId: id(3),
      email: request.email,
      status: server.status,
      ...(server.status === "found"
        ? { target: { ...target, email: request.email } }
        : {}),
    });
  });
  const issue = vi.fn<Transport["issue"]>(async (raw, options) => {
    const request = parseInstanceOwnerRecoveryRequest(
      raw,
      scope.projectReference,
    );
    if (request.command !== "instance-owner-recovery.issue")
      throw platformError("invalid_input");
    options.dispatched();
    const issuedAt = new Date().toISOString(),
      receipt = parseInstanceOwnerRecoveryReceipt({
        command: request.command,
        projectReference: request.projectReference,
        instanceId: request.instanceId,
        requestId: request.requestId,
        target: request.target,
        resetId: id(50),
        issuedAt,
        expiresAt: new Date(Date.parse(issuedAt) + 1800000).toISOString(),
        scopeRevision: 1,
      });
    receipts.set(request.requestId, receipt);
    if (server.lost) {
      server.lost = false;
      throw platformError("transport_outcome_unknown");
    }
    return receipt;
  });
  const read = vi.fn<Transport["read"]>(async (raw) => {
    const request = parseInstanceOwnerRecoveryRequest(
      raw,
      scope.projectReference,
    );
    if (request.command !== "instance-owner-recovery.read")
      throw platformError("invalid_input");
    return receipts.get(request.requestId) ?? null;
  });
  const raw = "ab".repeat(32),
    generate = vi.fn(() => ({
      token: raw,
      tokenDigest: instanceInvitationTokenDigest(raw),
    }));
  const owner = createBrowserInstanceOwnerRecoveryView({
    scope,
    lifetime: lifetime.signal,
    storage: memory.storage,
    transport: { lookup, issue, read },
    tokens: { generate },
  });
  return {
    ...memory,
    lifetime,
    owner,
    lookup,
    issue,
    read,
    generate,
    server,
    target,
    receipts,
    raw,
    dispose: owner.dispose,
  };
}
