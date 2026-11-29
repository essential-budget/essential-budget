import { expect, it } from "vitest";
import { z } from "zod";
import { hostedFunctionCatalog } from "@essential-budget/core/hosted-function-artifacts";
import {
  recoverProvisioningFunctionStage as recover,
  observeProvisioningFunctionStage as observe,
  prepareProvisioningFunctionStage as prepare,
  type ProvisioningFunctionStageRecord,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import { createProvisioningFunctionStageCoordinator } from "../src/provisioning-function-stage-coordinator.js";
import { createProvisioningFunctionUploader } from "../src/provisioning-function-uploader.js";
import { createProvisioningFunctionPublisher } from "../src/provisioning-function-publisher.js";
import { provisioningOriginRead } from "../src/provisioning-origin-sql.js";
import {
  provisioningUpgradeFunctionStageCommit,
  provisioningUpgradeFunctionStageRead,
} from "../src/provisioning-upgrade-function-stage-sql.js";
import { currentProject } from "./provisioning-migration-fixture.js";
import {
  origin,
  record,
  credential,
  publishedFunctions,
  upgradeBuildId,
  upgradeHolder as holder,
  upgradeIntent,
  upgradeReceipt,
  upgradedFunctions,
  stageIntent,
} from "./provisioning-function-stage-fixture.js";
import { uploadBuild } from "./provisioning-function-upload-fixture.js";

// A synthetic service for one upgrade: the group runs version 1 of every function, and the server
// accepts only the upgrade stage statement, enforcing the lease term on every write the way the
// fence does. A write of any other statement, such as setup's creation record, is refused and
// recorded. Uploads answer with version 2; the bulk update publishes them.
const signal = () => new AbortController().signal;
const querySchema = z.object({
  query: z.string(),
  parameters: z.array(z.string()),
  read_only: z.boolean(),
});
const writeSchema = z.strictObject({
  holder: z.string(),
  epoch: z.number(),
  previous: z.unknown(),
  next: z.unknown(),
  ledger: z.unknown(),
});
const build = () => ({ ...uploadBuild(), buildId: upgradeBuildId });
const intent = (epoch = 1) => ({
  ...upgradeIntent(origin, epoch),
  manifest: uploadBuild().functions,
});
function fixture() {
  const events: string[] = [];
  const state = {
    lease: { holder, epoch: 1, live: true },
    stages: new Map<number, unknown>(),
    functions: publishedFunctions() as unknown,
    local: null as ProvisioningFunctionStageRecord | null,
    holders: new Set<string>(),
  };
  const store = {
    signal: new AbortController().signal,
    async recover(remote: unknown) {
      state.local = recover(state.local, remote);
      return state.local;
    },
    async observe(expected: unknown, receipt: unknown) {
      state.local = observe(state.local ?? prepare(expected), receipt);
      return state.local;
    },
  };
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      let result: unknown,
        status = 201;
      if (init.method === "PUT") {
        events.push("publish");
        state.functions = upgradedFunctions();
        result = { functions: state.functions };
        status = 200;
      } else if (init.method === "GET") {
        status = 200;
        if (url.endsWith("/functions")) {
          events.push("functions-read");
          result = state.functions;
        } else result = currentProject;
      } else if (url.includes("/functions/deploy?")) {
        const slug = new URL(url).searchParams.get("slug")!,
          service = hostedFunctionCatalog.find((entry) => entry.slug === slug)!;
        events.push("upload:" + service.service);
        const receipt = upgradeReceipt(service.service);
        result = {
          id: receipt.id,
          slug: receipt.slug,
          name: receipt.slug,
          status: "ACTIVE",
          version: receipt.version,
          verify_jwt: receipt.verifyJwt,
          entrypoint_path: receipt.entrypointPath,
          import_map: receipt.importMap,
          import_map_path: receipt.importMapPath,
          ezbr_sha256: receipt.bundleSha256,
        };
      } else {
        const body = querySchema.parse(JSON.parse(String(init.body)));
        if (body.query === provisioningOriginRead)
          result = [
            {
              format: 1,
              origin_id: origin.originId,
              created_at: origin.createdAt,
              intent: record.intent,
              project: record.project,
            },
          ];
        else if (body.read_only) {
          expect(body.query).toBe(provisioningUpgradeFunctionStageRead);
          result = [
            {
              present: true,
              stage: state.stages.get(Number(body.parameters[0])) ?? null,
            },
          ];
        } else if (
          body.parameters[0] !== provisioningUpgradeFunctionStageCommit
        ) {
          events.push("other-write");
          result = { message: "synthetic refusal" };
          status = 400;
        } else {
          const write = writeSchema.parse(JSON.parse(body.parameters[1]!));
          state.holders.add(write.holder);
          const lease = state.lease;
          if (
            !lease.live ||
            write.holder !== lease.holder ||
            write.epoch !== lease.epoch ||
            JSON.stringify(state.stages.get(write.epoch) ?? null) !==
              JSON.stringify(write.previous)
          ) {
            events.push("refused-write");
            result = { message: "synthetic refusal" };
            status = 400;
          } else {
            events.push("write");
            state.stages.set(write.epoch, write.next);
            result = [{ committed: true }];
          }
        }
      }
      const response = Response.json(result, { status });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  const owner = new AbortController().signal;
  return {
    events,
    state,
    coordinator: createProvisioningFunctionStageCoordinator(
      build(),
      {},
      effects,
      owner,
      holder,
    ),
    uploader: createProvisioningFunctionUploader(
      build(),
      {},
      effects,
      store,
      owner,
      holder,
    ),
    publisher: createProvisioningFunctionPublisher(
      build(),
      {},
      effects,
      store,
      owner,
      holder,
    ),
    initial: createProvisioningFunctionStageCoordinator(
      build(),
      {},
      effects,
      owner,
    ),
  };
}

it("stages and publishes a later build's complete set within one term, leaving the creation record alone", async () => {
  const f = fixture();
  const prepared = await f.coordinator.prepare(intent(), credential, signal());
  expect(f.events).toEqual(["functions-read", "write"]);
  expect(f.state.local).toBe(null);
  let stage = prepared;
  for (const { service } of hostedFunctionCatalog) {
    stage = await f.uploader.stage(stage.intent, service, credential, signal());
    expect(stage.stages[service].receipt?.version).toBe(2);
  }
  stage = await f.publisher.publish(stage.intent, credential, signal());
  expect(stage.publication).toEqual({ dispatched: true, matched: true });
  expect(f.state.stages.get(1)).toEqual(JSON.parse(JSON.stringify(stage)));
  expect(f.events.filter((value) => value.startsWith("upload:"))).toHaveLength(
    10,
  );
  expect(f.events.filter((value) => value === "publish")).toHaveLength(1);
  expect(f.events).not.toContain("refused-write");
  expect(f.events).not.toContain("other-write");
  expect([...f.state.holders]).toEqual([holder]);
  expect(JSON.stringify(stage)).not.toContain(holder);
  // Replays read the committed term record without another write, upload or publication.
  const count = f.events.length;
  expect(await f.coordinator.prepare(intent(), credential, signal())).toEqual(
    stage,
  );
  expect(
    await f.uploader.stage(stage.intent, "images", credential, signal()),
  ).toEqual(stage);
  expect(f.events.slice(count)).not.toContain("write");
  expect(f.events.slice(count)).not.toContain("upload:images");
});

it("refuses to start a term while the published set is not exactly its baseline", async () => {
  const f = fixture();
  f.state.functions = publishedFunctions().map((entry) =>
    entry.slug === "eb-images" ? { ...entry, version: 3 } : entry,
  );
  await expect(
    f.coordinator.prepare(intent(), credential, signal()),
  ).rejects.toMatchObject({ code: "recovery_required" });
  f.state.functions = publishedFunctions().filter(
    (entry) => entry.slug !== "eb-images",
  );
  await expect(
    f.coordinator.prepare(intent(), credential, signal()),
  ).rejects.toMatchObject({ code: "recovery_required" });
  expect(f.events).not.toContain("write");
  expect(f.state.stages.size).toBe(0);
});

it("sends no upload once its term is lost, and a new term stages apart from the old one", async () => {
  const f = fixture();
  let stage = await f.coordinator.prepare(intent(), credential, signal());
  stage = await f.uploader.stage(stage.intent, "images", credential, signal());
  // Another holder takes the lease over at the next epoch.
  f.state.lease = {
    holder: "00000000-0000-4000-8000-0000000000b2",
    epoch: 2,
    live: true,
  };
  const count = f.events.length;
  await expect(
    f.uploader.stage(stage.intent, "image-cleanup", credential, signal()),
  ).rejects.toMatchObject({ code: "capability_unavailable" });
  expect(f.events.slice(count)).toEqual(["refused-write"]);
  // The old term's record keeps what it had; the new term starts from nothing.
  expect(f.state.stages.get(1)).toEqual(JSON.parse(JSON.stringify(stage)));
  f.state.lease = { holder, epoch: 3, live: true };
  const next = await f.coordinator.prepare(intent(3), credential, signal());
  expect(next.intent).toMatchObject({ upgrade: { epoch: 3 } });
  expect(f.state.stages.get(3)).toEqual(JSON.parse(JSON.stringify(next)));
  expect(f.state.stages.get(1)).toEqual(JSON.parse(JSON.stringify(stage)));
});

it("keeps initial setup and upgrade terms apart in both directions, before any write", async () => {
  const f = fixture();
  await expect(
    f.coordinator.prepare(stageIntent(), credential, signal()),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    f.initial.prepare(intent(), credential, signal()),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    f.coordinator.read(record, credential, signal()),
  ).rejects.toMatchObject({ code: "invalid_input" });
  expect(await f.coordinator.read(record, credential, signal(), 1)).toEqual({
    origin,
    stage: null,
  });
  expect(f.events).not.toContain("write");
});
