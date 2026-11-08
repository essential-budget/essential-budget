import { budgetPortableKinds } from "@essential-budget/core/portable-manifest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backupCreateRequestSchema,
  backupListRequestSchema,
  backupGenerationSchema,
} from "@essential-budget/core";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
const id = "00000000-0000-4000-8000-000000000001",
  other = "00000000-0000-4000-8000-000000000002";
const now = "2026-11-01T00:00:00.000Z";
const ready = {
  state: "ready",
  mode: "hosted",
  instanceId: id,
  user: { id, email: null },
  instanceRole: "member",
  preferences: { language: "en", formatLocale: "en-US", appearance: "device" },
  timezone: "UTC",
  selectedBudgetId: null,
  localRecoveryRequired: false,
  welcomeComplete: false,
  scopeRevision: 0,
  budgets: [],
};
const command = backupCreateRequestSchema.parse({
  requestId: id,
  scope: { kind: "budget", budgetId: id },
  kind: "logical",
});
const query = backupListRequestSchema.parse({
  budgetId: id,
  limit: 1,
  cursor: null,
});
const generation = backupGenerationSchema.parse({
  id,
  scope: { kind: "budget", budgetId: id },
  kind: "logical",
  parentId: null,
  state: "published",
  formatVersion: 1,
  schemaChecksum: "a".repeat(64),
  keyFingerprint: "b".repeat(64),
  manifestSha256: "c".repeat(64),
  verifiedAt: now,
  publishedAt: now,
  createdAt: now,
  version: 1,
});
const page = {
  budgetId: id,
  currentGenerationId: id,
  generations: [generation],
  nextCursor: null,
};
const jobs = { budgetId: id, jobs: [], nextCursor: null };
const receipt = { requestId: id, jobId: other };
function setup(
  execute: DataTransport["execute"] = async (call) => {
    call.dispatched();
    return call.operation === "backup.read"
      ? generation
      : call.operation === "backup.list"
        ? page
        : call.operation === "backup.jobs"
          ? jobs
          : receipt;
  },
  mode: "local" | "hosted" = "hosted",
) {
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id, mode }),
    session = scope.bind(connection, { ...ready, mode }),
    transport = { execute: vi.fn(execute) };
  return {
    scope,
    connection,
    session,
    transport,
    adapter: createDataAdapter({
      connection,
      scope,
      transport,
      timeoutMs: 100,
    }),
  };
}
afterEach(() => vi.useRealTimers());
describe("scoped hosted backup management", () => {
  it("returns exact durable receipts and correlated metadata and discovery pages", async () => {
    const h = setup();
    expect(await h.adapter.backups.create(h.session, command)).toEqual(receipt);
    expect(
      await h.adapter.backups.read(h.session, { generationId: id }),
    ).toEqual(generation);
    const results = await Promise.all([
      h.adapter.backups.list(h.session, query),
      h.adapter.backups.jobs(h.session, query),
    ]);
    expect(results).toEqual([page, jobs]);
    expect(
      h.transport.execute.mock.calls.map(([call]) => call.operation),
    ).toEqual(["backup.mutate", "backup.read", "backup.list", "backup.jobs"]);
    expect(
      h.transport.execute.mock.calls.every(([call]) => call.signal.aborted),
    ).toBe(true);
  });
  it("rejects invalid requests and unavailable native operations before effects", async () => {
    const h = setup();
    const forged = { ...command, passphrase: "Synthetic forbidden secret" };
    await expect(
      h.adapter.backups.create(h.session, forged),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      h.adapter.backups.read(h.session, { generationId: "bad" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      h.adapter.backups.list(h.session, { ...query, limit: 0 }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      h.adapter.backups.jobs(h.session, { ...query, limit: 51 }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.transport.execute).not.toHaveBeenCalled();
    const local = setup(undefined, "local");
    for (const invoke of [
      () => local.adapter.backups.create(local.session, command),
      () => local.adapter.backups.read(local.session, { generationId: id }),
      () => local.adapter.backups.list(local.session, query),
      () => local.adapter.backups.jobs(local.session, query),
    ])
      await expect(invoke()).rejects.toMatchObject({
        code: "capability_unavailable",
      });
    expect(local.transport.execute).not.toHaveBeenCalled();
  });
  it("refuses wrong generation, budget, cursor and receipt correlations", async () => {
    const h = setup();
    h.transport.execute.mockResolvedValue({ ...generation, id: other });
    await expect(
      h.adapter.backups.read(h.session, { generationId: id }),
    ).rejects.toMatchObject({ code: "retry_later" });
    for (const reply of [
      { ...page, budgetId: other },
      { ...page, nextCursor: { createdAt: now, id: other } },
      {},
    ]) {
      h.transport.execute.mockResolvedValue(reply);
      await expect(
        h.adapter.backups.list(h.session, query),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
    h.transport.execute.mockResolvedValue({ ...jobs, budgetId: other });
    await expect(
      h.adapter.backups.jobs(h.session, query),
    ).rejects.toMatchObject({ code: "retry_later" });
    h.transport.execute.mockResolvedValue({ ...receipt, requestId: other });
    await expect(
      h.adapter.backups.create(h.session, command),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: id,
    });
  });
  it("retains uncertain creation after timeout and releases capacity for an exact retry", async () => {
    vi.useFakeTimers();
    const h = setup(async (call) => {
      call.dispatched();
      return new Promise(() => {});
    });
    const pending = h.adapter.backups.create(h.session, command),
      checked = expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
    await vi.advanceTimersByTimeAsync(100);
    await checked;
    h.transport.execute.mockResolvedValue(receipt);
    expect(await h.adapter.backups.create(h.session, command)).toEqual(receipt);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("invalidates stale discovery and creation replies after sign-out", async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    const h = setup(async (call) => {
      call.dispatched();
      return new Promise((resolve) => resolvers.push(resolve));
    });
    const read = h.adapter.backups.list(h.session, query),
      create = h.adapter.backups.create(h.session, command);
    const checks = [
      expect(read).rejects.toMatchObject({ code: "cancelled" }),
      expect(create).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      }),
    ];
    h.scope.clear();
    await Promise.all(checks);
    resolvers[0]!(page);
    resolvers[1]!(receipt);
    await Promise.resolve();
    await expect(
      h.adapter.backups.jobs(h.session, query),
    ).rejects.toMatchObject({ code: "cancelled" });
  });
  it("uses only pinned hosted RPC routes with transient authentication and no stored secrets", async () => {
    const h = setup(),
      reference = "a".repeat(20),
      origin = `https://${reference}.supabase.co`;
    const accessToken =
      "e30." +
      Buffer.from(
        JSON.stringify({
          sub: id,
          session_id: other,
          role: "authenticated",
          iss: origin + "/auth/v1",
          aud: "authenticated",
        }),
      ).toString("base64url") +
      ".synthetic";
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(init).toMatchObject({
        method: "POST",
        redirect: "error",
        cache: "no-store",
        credentials: "omit",
      });
      const values = url.endsWith("fn_session_bootstrap")
        ? ready
        : url.endsWith("fn_backup_create")
          ? receipt
          : url.endsWith("fn_backup_read")
            ? generation
            : url.endsWith("fn_backup_list")
              ? page
              : jobs;
      const response = Response.json(values);
      Object.defineProperty(response, "url", { value: url });
      return response;
    });
    const adapter = createDataAdapter({
      connection: h.connection,
      scope: h.scope,
      transport: createHostedDataTransport(
        {
          projectReference: reference,
          publishableKey: "sb_publishable_" + "p".repeat(32),
          userId: id,
        },
        { fetch, credentials: async () => ({ userId: id, accessToken }) },
      ),
    });
    const session = h.scope.bind(
      h.connection,
      await adapter.bootstrap(h.connection),
    );
    await adapter.backups.create(session, command);
    await adapter.backups.read(session, { generationId: id });
    await adapter.backups.list(session, query);
    await adapter.backups.jobs(session, query);
    expect(fetch.mock.calls.map(([url]) => url.split("/").at(-1))).toEqual([
      "fn_session_bootstrap",
      "fn_backup_create",
      "fn_backup_read",
      "fn_backup_list",
      "fn_backup_jobs",
    ]);
    expect(JSON.parse(String(fetch.mock.calls[1]![1].body))).toEqual({
      request: command,
    });
  });
});

const downloadBegin = {
  operation: "begin" as const,
  requestId: id,
  budgetId: id,
  generationId: id,
};
const downloadReady = {
  state: "download-ready",
  requestId: id,
  downloadId: other,
  budgetId: id,
  generationId: id,
  capturedAt: now,
  expiresAt: "2026-11-01T00:02:00.000Z",
  rowCount: 2,
  byteCount: 100,
  imageCount: 0,
  material: {
    format: "essential-budget-recovery-key-v1",
    keyId: id,
    recipient: "age1" + "q".repeat(58),
    encryptedIdentity: btoa(
      `age-encryption.org/v1\n-> scrypt ${"A".repeat(22)} 18\n${"A".repeat(43)}\n--- ${"A".repeat(43)}\n` +
        "x".repeat(107),
    ),
    identitySha256: "a".repeat(64),
  },
  root: { id: other, ciphertextBytes: 512, ciphertextSha256: "b".repeat(64) },
};
const downloadEnded = {
  state: "download-ended",
  downloadId: other,
  requestId: id,
};
describe("scoped backup download lease adapter", () => {
  it("keeps exact begin replay and correlated inspection, renewal and release", async () => {
    const h = setup();
    h.transport.execute.mockResolvedValue(downloadReady);
    expect(
      await h.adapter.backupDownloads.lease(h.session, downloadBegin),
    ).toEqual(downloadReady);
    expect(
      await h.adapter.backupDownloads.lease(h.session, downloadBegin),
    ).toEqual(downloadReady);
    for (const operation of ["inspect", "renew"] as const)
      expect(
        await h.adapter.backupDownloads.lease(h.session, {
          operation,
          downloadId: other,
        }),
      ).toEqual(downloadReady);
    h.transport.execute.mockResolvedValue(downloadEnded);
    expect(
      await h.adapter.backupDownloads.lease(h.session, {
        operation: "release",
        downloadId: other,
      }),
    ).toEqual(downloadEnded);
    h.transport.execute.mockResolvedValue({ state: "download-unavailable" });
    expect(
      await h.adapter.backupDownloads.lease(h.session, downloadBegin),
    ).toEqual({ state: "download-unavailable" });
    expect(
      h.transport.execute.mock.calls.every(
        ([call]) =>
          call.operation === "backup.download.mutate" && call.signal.aborted,
      ),
    ).toBe(true);
  });
  it("rejects invalid input and deferred local operations before dispatch", async () => {
    const h = setup();
    await expect(
      h.adapter.backupDownloads.lease(h.session, {
        ...downloadBegin,
        requestId: "bad",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.transport.execute).not.toHaveBeenCalled();
    const local = setup(undefined, "local");
    await expect(
      local.adapter.backupDownloads.lease(local.session, downloadBegin),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(local.transport.execute).not.toHaveBeenCalled();
  });
  it("retains uncertainty when a response belongs to another download, generation or request", async () => {
    const h = setup();
    for (const reply of [
      { ...downloadReady, requestId: other },
      { ...downloadReady, generationId: other },
      { ...downloadReady, budgetId: other },
      {},
    ]) {
      h.transport.execute.mockResolvedValue(reply);
      await expect(
        h.adapter.backupDownloads.lease(h.session, downloadBegin),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
    }
    h.transport.execute.mockResolvedValue({ ...downloadReady, downloadId: id });
    await expect(
      h.adapter.backupDownloads.lease(h.session, {
        operation: "renew",
        downloadId: other,
      }),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    h.transport.execute.mockResolvedValue(downloadReady);
    await expect(
      h.adapter.backupDownloads.lease(h.session, {
        operation: "release",
        downloadId: other,
      }),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
  });
  it("preserves a dispatched begin identity across timeout and exact retry", async () => {
    vi.useFakeTimers();
    const h = setup(async (call) => {
      call.dispatched();
      return new Promise(() => {});
    });
    const pending = h.adapter.backupDownloads.lease(h.session, downloadBegin),
      check = expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
    await vi.advanceTimersByTimeAsync(100);
    await check;
    h.transport.execute.mockResolvedValue(downloadReady);
    expect(
      await h.adapter.backupDownloads.lease(h.session, downloadBegin),
    ).toEqual(downloadReady);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("invalidates in-flight holds on sign-out without declaring server-side release", async () => {
    let finish: (v: unknown) => void = () => {};
    const h = setup(async (call) => {
      call.dispatched();
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const pending = h.adapter.backupDownloads.lease(h.session, downloadBegin),
      check = expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: id,
      });
    h.scope.clear();
    await check;
    finish(downloadReady);
    await Promise.resolve();
    await expect(
      h.adapter.backupDownloads.lease(h.session, {
        operation: "release",
        downloadId: other,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
  });
});

const exportRequest = {
  operation: "context" as const,
  downloadId: other,
  generationId: id,
};
const exportContext = {
  state: "export-context",
  downloadId: other,
  manifest: {
    format: "essential-budget-hosted-v1",
    contentVersion: 1,
    scope: "budget",
    generationId: id,
    sourceId: id,
    sourceRevision: 0,
    capturedAt: now,
    currencyLocked: true,
    key: {
      keyId: id,
      recipient: downloadReady.material.recipient,
      identitySha256: downloadReady.material.identitySha256,
    },
    firstPage: downloadReady.root,
    pageCount: 1,
    dataPartCount: 2,
    imageCount: 0,
    rowCount: 2,
    byteCount: 100,
    contents: {
      ...Object.fromEntries(budgetPortableKinds.map((kind) => [kind, 0])),
      budget: 1,
      "budget-guard": 1,
    },
  },
};
describe("scoped immutable export metadata", () => {
  it("returns captured context and terminal results through the shared read boundary", async () => {
    const h = setup();
    for (const reply of [
      exportContext,
      downloadEnded,
      { state: "download-unavailable" },
    ]) {
      h.transport.execute.mockResolvedValue(reply);
      expect(
        await h.adapter.backupExports.read(h.session, exportRequest),
      ).toEqual(reply);
    }
    expect(
      h.transport.execute.mock.calls.every(
        ([call]) =>
          call.operation === "backup.export.read" && call.signal.aborted,
      ),
    ).toBe(true);
  });
  it("refuses malformed input and native export metadata before dispatch", async () => {
    const h = setup();
    await expect(
      h.adapter.backupExports.read(h.session, {
        ...exportRequest,
        generationId: "bad",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.transport.execute).not.toHaveBeenCalled();
    const native = setup(undefined, "local");
    await expect(
      native.adapter.backupExports.read(native.session, exportRequest),
    ).rejects.toMatchObject({ code: "capability_unavailable" });
    expect(native.transport.execute).not.toHaveBeenCalled();
  });
  it("rejects valid-looking results with wrong download or generation correlation", async () => {
    const h = setup();
    for (const reply of [
      {},
      { ...exportContext, downloadId: id },
      {
        ...exportContext,
        manifest: { ...exportContext.manifest, generationId: other },
      },
      { ...downloadEnded, downloadId: id },
    ]) {
      h.transport.execute.mockResolvedValue(reply);
      await expect(
        h.adapter.backupExports.read(h.session, exportRequest),
      ).rejects.toMatchObject({ code: "retry_later" });
    }
  });
  it("rejects late metadata after scope invalidation", async () => {
    const h = setup();
    let resolve!: (value: unknown) => void;
    h.transport.execute.mockImplementation(async (call) => {
      call.dispatched();
      return new Promise((done) => {
        resolve = done;
      });
    });
    const result = h.adapter.backupExports.read(h.session, exportRequest);
    const rejected = expect(result).rejects.toMatchObject({
      code: "cancelled",
    });
    h.scope.clear();
    resolve(exportContext);
    await rejected;
    expect(h.transport.execute.mock.calls[0]?.[0].signal.aborted).toBe(true);
  });
});
