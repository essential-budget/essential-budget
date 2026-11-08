import { initializeImageTestValidator } from "../../packages/platform/tests/image-validator-fixture.js";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  afterEach,
  describe,
  expect,
  it,
} from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { account, auth, stage, target } from "./portable-restore-fixture.js";
import { validateImageBytes } from "../../packages/platform/src/server/image-validation.js";
import { platformError } from "../../packages/core/src/errors.js";
import { runRestoreImageStep } from "../../packages/platform/src/server/restore-image-step.js";
import { createHostedRestoreImageStorage } from "../../packages/platform/src/server/hosted-restore-image-storage.js";
const bytes = new Uint8Array(
  readFileSync("packages/platform/tests/fixtures/images/rgb.png"),
);
const metadata = {
  mimeType: "image/png" as const,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  byteSize: bytes.length,
  width: 3,
  height: 2,
};
const source = id(18000);
const file = {
  id: source,
  owner_user_id: null,
  budget_id: budget,
  kind: "image",
  state: "confirmed",
  mime_type: metadata.mimeType,
  sha256: metadata.sha256,
  byte_size: String(bytes.length),
  width: 3,
  height: 2,
  created_at: account.created_at,
  confirmed_at: account.updated_at,
};
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 1000,
};
describe("actual restored-image SQL with immutable service transport and decoder", () => {
  let database: DisposableDatabase, stageId: string;
  let sequence = 18010;
  const sql = async (query: string) => {
    const result = await database.sql(`BEGIN;${auth()}SELECT ${query};COMMIT;`);
    return JSON.parse(result.split("\n").at(-2) ?? "null") as unknown;
  };
  beforeAll(async () => {
    await initializeImageTestValidator();
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  beforeEach(async () => {
    const result =
      await database.sql(`BEGIN;${auth()}${stage({ "file-object": [file] }, false, id(sequence++))}
   SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_project_step(${target},0);SELECT ${target};COMMIT;`);
    stageId = result.split("\n").at(-2) ?? "";
    if (!/^[a-f0-9-]{36}$/.test(stageId))
      throw new Error("Missing synthetic byte stage");
  });
  afterEach(async () => {
    await database.sql(
      `BEGIN;UPDATE public.users SET disabled_at=NULL WHERE id='${id(1)}';UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id='${stageId}';SELECT eb_private.fn_portable_restore_purge('${stageId}',true);COMMIT;`,
    );
  });
  function harness() {
    const controller = new AbortController();
    const state: {
      bytes: Uint8Array<ArrayBuffer> | null;
      afterUpload: () => Promise<void>;
      uploads: number;
      lost: boolean;
    } = { bytes: null, afterUpload: async () => {}, uploads: 0, lost: false };
    const storage = createHostedRestoreImageStorage(
      config,
      {
        now: () => Date.now(),
        fetch: async (url, init) => {
          let payload: ConstructorParameters<typeof Response>[0],
            status = 200,
            mime = "application/json";
          if (init.method === "POST") {
            if (!(init.body instanceof ArrayBuffer))
              throw new Error("Expected synthetic image buffer");
            expect(new Headers(init.headers).get("x-upsert")).toBe("false");
            state.uploads++;
            state.bytes = new Uint8Array(init.body).slice();
            await state.afterUpload();
            if (state.lost)
              throw new Error("Synthetic lost durable image upload");
            payload = JSON.stringify({
              Key: "eb-images/" + url.split("/").at(-1),
            });
          } else if (state.bytes) {
            payload = state.bytes.slice().buffer;
            mime = "image/png";
          } else {
            status = 404;
            payload = JSON.stringify({ code: "NoSuchKey" });
          }
          const response = new Response(payload, {
            status,
            headers: { "content-type": mime },
          });
          Object.defineProperty(response, "url", { value: url });
          return response;
        },
      },
      controller.signal,
    );
    const request = { stageId, sourceObjectId: source };
    const ports = {
      reserve: () =>
        sql(
          `eb_private.fn_portable_restore_image_reserve('${stageId}','${source}')`,
        ),
      read: storage.read,
      source: async () => bytes.slice(),
      upload: storage.upload,
      validate: validateImageBytes,
      verify: (_request: unknown, actual: unknown) =>
        sql(
          `eb_private.fn_portable_restore_image_verify('${stageId}','${source}',${json(actual)})`,
        ),
      now: () => Date.now(),
    };
    return {
      state,
      ports,
      controller,
      run: () => runRestoreImageStep(request, ports, controller.signal),
    };
  }
  it("decodes, reads back and verifies actual SQL reservations without publishing file metadata", async () => {
    const h = harness();
    const result = await h.run();
    expect(result.state).toBe("image-verified");
    expect(
      await sql(`eb_private.fn_portable_restore_images_complete('${stageId}')`),
    ).toEqual({
      stageId,
      selectedStages: 1,
      images: 1,
      state: "images-verified",
    });
    expect(
      await database.sql("SELECT count(*) FROM public.file_objects;"),
    ).toBe("0");
    expect(h.state.bytes).toEqual(bytes);
    expect((await h.run()).state).toBe("image-verified");
    expect(h.state.uploads).toBe(1);
  });
  it("recovers a lost immutable upload reply using actual stored bytes before SQL verification", async () => {
    const h = harness();
    h.state.lost = true;
    expect((await h.run()).state).toBe("image-verified");
    expect(h.state.uploads).toBe(1);
    expect(
      await database.sql(
        `SELECT count(*) FROM eb_private.portable_restore_images WHERE stage_id='${stageId}' AND verified_at IS NOT NULL;`,
      ),
    ).toBe("1");
  });
  it("refuses attestation after actor revocation during upload and retains cleanup ownership", async () => {
    const h = harness();
    h.state.afterUpload = () =>
      database
        .sql(
          `UPDATE public.users SET disabled_at=clock_timestamp() WHERE id='${id(1)}';`,
        )
        .then(() => {});
    await expect(h.run()).rejects.toEqual(
      platformError("transport_outcome_unknown"),
    );
    expect(
      await database.sql(
        `SELECT count(*) FROM eb_private.portable_restore_images WHERE stage_id='${stageId}' AND verified_at IS NOT NULL;`,
      ),
    ).toBe("0");
    await database.sql(
      `UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id='${stageId}';SELECT eb_private.fn_portable_restore_purge('${stageId}',true);`,
    );
    expect(
      await database.sql(
        `SELECT count(*),bool_and(eb_private.fn_portable_restore_image_cleanup_allowed(object_id)) FROM eb_private.portable_restore_image_cleanup WHERE stage_id='${stageId}';`,
      ),
    ).toBe("1|t");
  });
  it("keeps a cancelled late upload eligible for cleanup after private stage removal", async () => {
    const h = harness();
    h.state.afterUpload = async () => {
      h.controller.abort();
    };
    expect(await h.run()).toEqual({ state: "interrupted" });
    await sql(`eb_private.fn_portable_restore_purge('${stageId}',false)`);
    expect(h.state.bytes).toEqual(bytes);
    expect(
      await database.sql(
        `SELECT count(*),bool_and(eb_private.fn_portable_restore_image_cleanup_allowed(object_id)) FROM eb_private.portable_restore_image_cleanup WHERE stage_id='${stageId}';`,
      ),
    ).toBe("1|t");
  });
});
