import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createRestoreImageHandler } from "../../packages/platform/src/server/restore-image-handler.js";
import { initializeImageTestValidator } from "../../packages/platform/tests/image-validator-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { auth } from "./portable-restore-fixture.js";
import { setup, imageRow } from "./restore-publication-fixture.js";

const bytes = new Uint8Array(
  readFileSync("packages/platform/tests/fixtures/images/rgb.png"),
);
const sha256 = createHash("sha256").update(bytes).digest("hex");
const configuration = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
};
const origin = `https://${configuration.projectReference}.supabase.co`;
const token = "synthetic.user.token";
const publicationRequest = z.object({ stageId: z.uuid() }).passthrough();
const captured = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), value: z.unknown() }),
  z.object({
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string() }),
  }),
]);
function reply(url: string, body: unknown, status = 200) {
  const response =
    body instanceof Uint8Array
      ? new Response(new Uint8Array(body).buffer, {
          status,
          headers: { "content-type": "image/png" },
        })
      : Response.json(body, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

describe("decoded stored image evidence with actual restore SQL", () => {
  let database: DisposableDatabase;
  let publish: z.infer<typeof publicationRequest>;
  beforeAll(initializeImageTestValidator);
  beforeEach(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture);
    const result = await database.sql(
      `BEGIN;${auth()}${setup({ rows: { "file-object": [{ ...imageRow, sha256, byte_size: String(bytes.length), width: 3, height: 2 }] } })}SELECT current_setting('synthetic.publish_request');COMMIT;`,
    );
    publish = publicationRequest.parse(
      JSON.parse(result.split("\n").at(-2) ?? "null"),
    );
  });
  afterEach(async () => {
    await database?.dispose();
  });

  function harness(
    options: { revoke?: boolean; lostUpload?: boolean; corrupt?: boolean } = {},
  ) {
    let stored: Uint8Array<ArrayBuffer> | undefined;
    let uploads = 0;
    let boundaryFailure: unknown;
    const fetch = async (url: string, init: RequestInit) => {
      const name = url.split("/").at(-1)!;
      const headers = new Headers(init.headers);
      expect(init.redirect).toBe("error");
      if (
        [
          "fn_restore_image_prepare",
          "fn_restore_image_attest",
          "fn_restore_image_confirm",
        ].includes(name)
      ) {
        const service = name === "fn_restore_image_attest";
        expect(headers.get("apikey")).toBe(
          service ? configuration.secretKey : configuration.publishableKey,
        );
        expect(headers.get("authorization")).toBe(
          service ? null : `Bearer ${token}`,
        );
        if (name === "fn_restore_image_confirm" && options.revoke)
          await database.sql(`DELETE FROM auth.sessions WHERE id='${id(101)}'`);
        const request: unknown = JSON.parse(String(init.body));
        const payload = z
          .object({ request: z.unknown() })
          .strict()
          .parse(request).request;
        // The SQL roles and statements are real. Only the HTTP/Storage boundary is synthetic.
        const result = await database.sql(`\\set QUIET on
          BEGIN;${service ? "" : auth()}SET LOCAL ROLE ${service ? "service_role" : "authenticated"};
          DO $capture$ DECLARE value jsonb; state text; message text; BEGIN
            BEGIN value:=to_jsonb(public.${name}(${json(payload)}));
              PERFORM set_config('synthetic.image_result',jsonb_build_object('ok',true,'value',value)::text,true);
            EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE,message=MESSAGE_TEXT;
              PERFORM set_config('synthetic.image_result',jsonb_build_object('ok',false,'error',jsonb_build_object('code',state,'message',message))::text,true);
            END;
          END $capture$;
          SELECT current_setting('synthetic.image_result');COMMIT;`);
        const resultValue = captured.parse(
          JSON.parse(result.split("\n").at(-1) ?? "null"),
        );
        if (service) expect(resultValue).toEqual({ ok: true, value: true });
        return resultValue.ok
          ? reply(url, resultValue.value)
          : reply(
              url,
              resultValue.error,
              resultValue.error.code === "42501" ? 403 : 400,
            );
      }
      expect(headers.get("apikey")).toBe(configuration.secretKey);
      expect(headers.has("authorization")).toBe(false);
      expect(z.uuid().safeParse(name).success).toBe(true);
      expect(url).toBe(
        `${origin}/storage/v1/object/${init.method === "GET" ? "authenticated/" : ""}eb-images/${name}`,
      );
      if (init.method === "GET")
        return stored
          ? reply(url, stored)
          : reply(url, { code: "NoSuchKey" }, 404);
      expect(headers.get("x-upsert")).toBe("false");
      expect(stored).toBeUndefined();
      stored = new Uint8Array(init.body as ArrayBuffer).slice();
      uploads++;
      if (options.corrupt) stored[0] = 0;
      if (options.lostUpload) throw new Error("Synthetic lost upload response");
      return reply(url, { Key: `eb-images/${name}` });
    };
    const handler = createRestoreImageHandler(configuration, {
      fetch: async (url, init) => {
        try {
          return await fetch(url, init);
        } catch (error) {
          if (!(
            error instanceof Error &&
            error.message === "Synthetic lost upload response"
          ))
            boundaryFailure = error;
          throw error;
        }
      },
      now: Date.now,
    });
    return {
      uploads: () => uploads,
      run: async () => {
        const response = await handler(
          new Request(origin + "/functions/v1/eb-restore-image", {
            method: "POST",
            headers: {
              authorization: `Bearer ${token}`,
              "content-type": "image/png",
              "x-eb-restore-stage": publish.stageId,
              "x-eb-source-object": imageRow.id,
            },
            body: bytes.slice().buffer,
          }),
        );
        if (boundaryFailure) throw boundaryFailure;
        return response;
      },
    };
  }
  const counts = () =>
    database.sql(
      "SELECT (SELECT count(*) FROM public.file_objects),(SELECT count(*) FROM eb_private.portable_restore_images WHERE attested_metadata IS NOT NULL),(SELECT count(*) FROM eb_private.portable_restore_images WHERE verified_at IS NOT NULL)",
    );

  it("recovers a lost upload reply, verifies actual bytes, replays and atomically publishes native metadata", async () => {
    const h = harness({ lostUpload: true });
    const result = await h.run();
    expect(result.status).toBe(200);
    const value: unknown = await result.json();
    expect(value).toMatchObject({
      state: "image-verified",
      metadata: { sha256, width: 3, height: 2, byteSize: bytes.length },
    });
    expect(await counts()).toBe("0|1|1");
    expect(await (await h.run()).json()).toEqual(value);
    expect(h.uploads()).toBe(1);
    await database.sql(
      `BEGIN;${auth()}SELECT eb_private.fn_portable_restore_publish(${json(publish)});COMMIT;`,
    );
    expect(
      await database.sql(
        "SELECT sha256,width,height,byte_size FROM public.file_objects",
      ),
    ).toBe(`${sha256}|3|2|${bytes.length}`);
  });
  it("cannot confirm after the real Auth session is deleted between evidence and confirmation", async () => {
    const result = await harness({ revoke: true }).run();
    expect(result.status).toBe(401);
    expect(await result.json()).toMatchObject({ code: "unauthenticated" });
    expect(await counts()).toBe("0|1|0");
  });
  it("never attests corrupted stored readback even when the uploaded source was valid", async () => {
    const result = await harness({ corrupt: true }).run();
    expect(result.status).toBe(400);
    expect(await result.json()).toMatchObject({ code: "invalid_image" });
    expect(await counts()).toBe("0|0|0");
  });
});
