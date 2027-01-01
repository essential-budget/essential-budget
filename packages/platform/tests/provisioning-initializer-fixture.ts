import { expect } from "vitest";
import { z } from "zod";
import { hostedFunctionCatalog } from "@essential-budget/core/hosted-function-artifacts";
import {
  parseProvisioningFunctionStageRecord,
  recoverProvisioningFunctionStage,
  observeProvisioningFunctionStage,
  type ProvisioningFunctionStageRecord,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import { createProvisioningInitializer } from "../src/server/provisioning-initializer.js";
import {
  provisioningOriginRead,
  provisioningOriginClaim,
} from "../src/provisioning-origin-sql.js";
import { provisioningMigrationApply } from "../src/provisioning-migration-sql.js";
import {
  provisioningFunctionStageRead,
  provisioningFunctionStageCommit,
} from "../src/provisioning-function-stage-sql.js";
import {
  provisioningVaultPreflight,
  provisioningVaultApply,
} from "../src/server/provisioning-vault-sql.js";
import {
  provisioningReleaseApply,
  provisioningReleaseCommit,
} from "../src/provisioning-release-sql.js";
import {
  migrationBuild,
  currentProject,
} from "./provisioning-migration-fixture.js";
import {
  uploadBuild,
  origin,
  record,
  credential,
} from "./provisioning-function-upload-fixture.js";
export { origin, record, credential };
export const uuid = (index: number) =>
  "00000000-0000-4000-8000-" + String(index).padStart(12, "0");
export const fingerprint = "c".repeat(64),
  publishableKey = "sb_publishable_" + "p".repeat(32),
  secretKey = "sb_secret_" + "s".repeat(32);
export const signal = () => new AbortController().signal;
const querySchema = z.object({
  query: z.string(),
  parameters: z.array(z.string()).optional(),
  read_only: z.boolean(),
});
const transitionSchema = z.object({ previous: z.unknown(), next: z.unknown() });
const releaseRequestSchema = z.strictObject({
  origin: z.unknown(),
  ledger: z.array(z.unknown()),
  release: z.strictObject({
    buildId: z.string(),
    migrationCount: z.number(),
    functionFingerprint: z.string(),
  }),
});
export function functionRows() {
  return hostedFunctionCatalog.map(({ service, slug, verifyJwt }, index) => ({
    id: uuid(index + 100),
    slug,
    name: slug,
    status: "ACTIVE",
    version: 1,
    created_at: 0,
    updated_at: 1000,
    verify_jwt: verifyJwt,
    entrypoint_path: "index.js",
    import_map: false,
    import_map_path: null,
    ezbr_sha256: "opaque-" + service,
  }));
}
export function initializerFixture(configuration: unknown = {}) {
  const upload = uploadBuild(),
    expectedSources = { ...upload.sources },
    migration = migrationBuild(),
    build = {
      buildId: upload.buildId,
      migrations: { manifest: migration.manifest, sources: migration.sources },
      functions: {
        manifest: upload.functions,
        sources: upload.sources,
        runtime: { format: 1, fingerprint, manifest: upload.functions },
      },
    },
    owner = new AbortController(),
    localOwner = new AbortController(),
    calls: { event: string; url: string; init: RequestInit }[] = [],
    events: string[] = [],
    onResponse: (
      event: string,
      init: RequestInit,
    ) => Promise<void> = async () => {};
  const onStore: (
    operation: string,
    owned: AbortSignal,
  ) => Promise<void> = async () => {};
  const state = {
    claimed: false,
    initialized: false,
    migrationWrites: 0,
    original: { ...origin },
    remote: null as ProvisioningFunctionStageRecord | null,
    local: null as ProvisioningFunctionStageRecord | null,
    functions: [] as ReturnType<typeof functionRows>,
    uploads: new Map<string, number>(),
    publications: 0,
    vaultWrites: 0,
    // The release ledger as the record SQL sees it: the first row, or an exact replay of it.
    releases: [] as Record<string, unknown>[],
    releaseWrites: 0,
    prepared: 0,
    stageWrites: 0,
    nonces: 0,
    runtimeProbes: 0,
    settings: { auth: false, realtime: false },
    publicKey: publishableKey,
    fingerprint,
    loggingSafe: true,
    applyPublication: true,
    failRead: false,
    applicationData: false,
    onResponse,
    onStore,
    nonceOverride: undefined as string | undefined,
    now: Date.parse(record.intent.requestedAt),
  };
  const store = {
    signal: localOwner.signal,
    async read(originId: string, owned: AbortSignal) {
      owned.throwIfAborted();
      expect(originId).toBe(origin.originId);
      if (state.failRead) throw new Error("private storage error");
      await state.onStore("read", owned);
      return state.local;
    },
    async recover(input: unknown, owned: AbortSignal) {
      owned.throwIfAborted();
      state.local = recoverProvisioningFunctionStage(state.local, input);
      events.push("local-recover");
      await state.onStore("recover", owned);
      return state.local;
    },
    async observe(intent: unknown, receipt: unknown, owned: AbortSignal) {
      owned.throwIfAborted();
      // The production store's existing schema and merge rules still bind this observation.
      const current = parseProvisioningFunctionStageRecord(state.local);
      expect(current.intent).toEqual(intent);
      state.local = observeProvisioningFunctionStage(current, receipt);
      events.push("local-receipt");
      await state.onStore("observe", owned);
      return state.local;
    },
  };
  function originalReply() {
    return [
      {
        format: 1,
        origin_id: state.original.originId,
        created_at: state.original.createdAt,
        intent: state.claimed ? state.original.intent : null,
        project: state.claimed ? state.original.project : null,
      },
    ];
  }
  const effects = {
    now: () => state.now,
    randomUUID() {
      state.nonces++;
      return state.nonceOverride ?? uuid(state.nonces + 200);
    },
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      let data: unknown,
        status = 200,
        event: string;
      if (url.includes(".supabase.co/functions/v1/")) {
        const index = hostedFunctionCatalog.findIndex(({ slug }) =>
          url.endsWith("/" + slug + "/__eb_runtime"),
        );
        expect(index).toBeGreaterThanOrEqual(0);
        state.runtimeProbes++;
        event = "runtime";
        data = {
          format: 1,
          service: hostedFunctionCatalog[index]!.service,
          fingerprint: state.fingerprint,
          projectReference: record.project.reference,
          functionId: uuid(index + 100),
          version: 1,
          nonce: new Headers(init.headers).get("x-eb-runtime-nonce"),
        };
      } else if (url.includes("/functions/deploy?")) {
        const slug = new URL(url).searchParams.get("slug"),
          service = hostedFunctionCatalog.find(
            (entry) => entry.slug === slug,
          )!.service;
        expect(state.remote!.stages[service].dispatched).toBe(true);
        expect(state.local!.stages[service].dispatched).toBe(true);
        expect(init.body).toBeInstanceOf(FormData);
        const file = (init.body as FormData).get("file");
        expect(file).toBeInstanceOf(Blob);
        if (!(file instanceof Blob)) throw new Error("missing source");
        expect(await file.text()).toBe(expectedSources[service]);
        state.uploads.set(service, (state.uploads.get(service) ?? 0) + 1);
        event = "upload:" + service;
        data = functionRows().find((row) => row.slug === slug);
        status = 201;
      } else if (url.endsWith("/functions")) {
        if (init.method === "PUT") {
          expect(state.uploads.size).toBe(10);
          expect(state.remote!.publication?.dispatched).toBe(true);
          state.publications++;
          if (state.applyPublication) state.functions = functionRows();
          data = { functions: state.functions };
          event = "publish";
        } else {
          data = state.functions;
          event = "functions";
        }
      } else if (
        url.endsWith("/config/auth") ||
        url.endsWith("/config/realtime")
      ) {
        const service = url.endsWith("/auth") ? "auth" : "realtime",
          key = service === "auth" ? "disable_signup" : "private_only";
        if (init.method === "PATCH") {
          expect(JSON.parse(String(init.body))).toEqual({ [key]: true });
          state.settings[service] = true;
          status = service === "auth" ? 200 : 204;
        }
        event = service + ":" + init.method;
        data = { [key]: state.settings[service] };
      } else if (url.endsWith("/api-keys?reveal=true")) {
        event = "keys";
        data = [
          { name: "default", type: "publishable", api_key: state.publicKey },
          { name: "default", type: "secret", api_key: secretKey },
        ];
      } else if (init.method === "GET") {
        expect(url).toBe(
          "https://api.supabase.com/v1/projects/" + record.project.reference,
        );
        event = "project";
        data = currentProject;
      } else {
        const body = querySchema.parse(JSON.parse(String(init.body)));
        status = 201;
        if (body.query === provisioningOriginRead) {
          event = "origin-read";
          data = originalReply();
        } else if (body.query === provisioningOriginClaim) {
          expect(body.read_only).toBe(false);
          state.claimed = true;
          event = "origin-claim";
          data = originalReply();
        } else if (body.query === provisioningFunctionStageRead) {
          event = "stage-read";
          data = [{ stage: state.remote, empty: state.remote === null }];
        } else if (body.query === provisioningVaultPreflight) {
          event = "vault-preflight";
          data = [{ logging_safe: state.loggingSafe }];
        } else if (body.query === provisioningVaultApply) {
          expect(state.remote?.publication?.matched).toBe(true);
          state.vaultWrites++;
          event = "vault-write";
          data = [{ configured: true }];
        } else if (body.query === provisioningReleaseApply) {
          expect(body.parameters![0]).toBe(provisioningReleaseCommit);
          const request = releaseRequestSchema.parse(
              JSON.parse(body.parameters![1]!),
            ),
            entry = { ordinal: 1, ...request.release };
          expect(request.ledger).toHaveLength(request.release.migrationCount);
          expect(state.settings).toEqual({ auth: true, realtime: true });
          state.releaseWrites++;
          if (state.releases.length === 0) state.releases = [entry];
          event = "release-write";
          data = [
            {
              recorded:
                JSON.stringify(state.releases) === JSON.stringify([entry]),
            },
          ];
        } else if (body.query === provisioningMigrationApply) {
          if (body.parameters![0] === provisioningFunctionStageCommit) {
            const transition = transitionSchema.parse(
              JSON.parse(body.parameters![1]!),
            );
            expect(transition.previous).toEqual(state.remote);
            if (state.remote === null) state.prepared++;
            state.remote = parseProvisioningFunctionStageRecord(
              transition.next,
            );
            state.stageWrites++;
            event = "stage-write";
          } else {
            state.initialized = true;
            state.migrationWrites++;
            event = "migration-write";
          }
          data = [{ committed: true }];
        } else if (body.query.includes("bridge_exists")) {
          event = "probe";
          data = [
            {
              postgres_major: 17,
              installation_exists: state.initialized,
              ledger_exists: state.initialized,
              bridge_exists: true,
              application_data: state.applicationData,
              rows_hidden: false,
            },
          ];
        } else if (body.query.includes("installation_exists")) {
          event = "catalog";
          data = [
            {
              postgres_major: 17,
              installation_exists: state.initialized,
              ledger_exists: state.initialized,
            },
          ];
        } else {
          expect(body.query).toContain(") AS ledger");
          event = "ledger";
          data = [
            {
              ledger: {
                postgresMajor: 17,
                installation: [{ singleton: true, mode: "hosted" }],
                migrations: migration.manifest.migrations.map(
                  (entry, index) => ({
                    id: entry.id,
                    ordinal: index + 1,
                    scope: entry.scope,
                    checksum: entry.sha256,
                  }),
                ),
              },
            },
          ];
        }
      }
      calls.push({ event, url, init });
      events.push(event);
      await state.onResponse(event, init);
      const response =
        status === 204
          ? new Response(null, { status })
          : Response.json(data, { status });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  const initialize = createProvisioningInitializer(
    build,
    configuration,
    effects,
    store,
    owner.signal,
  );
  return {
    build,
    owner,
    localOwner,
    state,
    store,
    effects,
    calls,
    events,
    initialize,
    run: (caller = signal()) =>
      initialize.initialize(record, credential, caller),
    renew: () =>
      createProvisioningInitializer(
        build,
        configuration,
        effects,
        store,
        owner.signal,
      ),
  };
}
