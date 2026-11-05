import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, expect, it } from "vitest";
import { z } from "zod";
import { personalPortableKinds } from "../../packages/core/src/portable-manifest.js";
import type { RecoveryKeyMaterial } from "../../packages/core/src/recovery-keys.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { createPersonalExportSession } from "../../packages/platform/src/personal-export-session.js";
import { createHostedPersonalImageDownload } from "../../packages/platform/src/hosted-personal-image-download.js";
import { createImageUserHandler } from "../../packages/platform/src/server/image-service-handlers.js";
import { createPortablePartSpool } from "../../packages/platform/src/portable-part-spool.js";
import { writePortablePersonalExport } from "../../packages/platform/src/portable-personal-export.js";
import { prepareExportFixtureKey } from "../../packages/platform/probes/portable-export-fixture.js";
import { recoverPersonalExportFixture } from "../../packages/platform/probes/personal-export-fixture.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { personalExportSeedWithImage } from "./personal-export-fixture.js";
import { fixture, claims, id, json } from "./mutation-fixture.js";

const image = new Uint8Array(
  readFileSync("packages/platform/tests/fixtures/images/rgb.png"),
);
const sha256 = createHash("sha256").update(image).digest("hex");
const configuration = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
};
const origin = `https://${configuration.projectReference}.supabase.co`;
const token =
  "e30." +
  Buffer.from(
    JSON.stringify({
      sub: id(1),
      session_id: id(101),
      role: "authenticated",
      iss: origin + "/auth/v1",
      aud: "authenticated",
    }),
  ).toString("base64url") +
  ".synthetic";
let database: DisposableDatabase;
let material: RecoveryKeyMaterial;
beforeAll(async () => {
  database = await DisposableDatabase.create();
  await database.sql(
    readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
  );
  const { manifest, sources } = readMigrations(process.cwd());
  await database.sql(migrationTransaction(manifest, "hosted", sources));
  await database.sql(
    fixture +
      personalExportSeedWithImage({
        sha256,
        byteSize: image.length,
        width: 3,
        height: 2,
      }),
  );
  material = await prepareExportFixtureKey();
});
afterAll(async () => {
  await database?.dispose();
});
async function query(sql: string): Promise<unknown> {
  const output = await database.sql(`\\set QUIET on\n${sql}`);
  return JSON.parse(output.split("\n").at(-1) ?? "null");
}
function reply(url: string, value: unknown) {
  const response = Response.json(value);
  Object.defineProperty(response, "url", { value: url });
  return response;
}

it("recovers all captured personal SQL kinds and actual images after capture release", async () => {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: id(900), mode: "hosted" });
  const adapter = createDataAdapter({
    connection,
    scope,
    transport: {
      async execute(call) {
        expect([
          "bootstrap",
          "personal.export.read",
          "personal.export.mutate",
        ]).toContain(call.operation);
        call.dispatched();
        const expression =
          call.operation === "bootstrap"
            ? "public.fn_session_bootstrap()"
            : `public.fn_personal_export(${json(call.request)})`;
        return query(`BEGIN;${claims()}SELECT ${expression};COMMIT;`);
      },
    },
  });
  const context = scope.bind(connection, await adapter.bootstrap(connection));
  const captures = createPersonalExportSession({
    connection,
    scope,
    exports: adapter.personalExports,
  });
  const operations: string[] = [];
  let signedURL = "",
    downloads = 0;
  // Real service authorization, pin/read SQL and archive crypto. The HTTP gateway
  // and Storage bytes are local synthetic boundaries, not hosted deployment proof.
  const handler = createImageUserHandler(configuration, {
    now: Date.now,
    async fetch(url, init) {
      const headers = new Headers(init.headers);
      expect(init.redirect).toBe("error");
      if (url === origin + "/auth/v1/user") {
        operations.push("auth");
        expect(headers.get("authorization")).toBe(`Bearer ${token}`);
        return reply(url, { id: id(1), role: "authenticated" });
      }
      const name = url.split("/").at(-1);
      if (name === "fn_image_pin" || name === "fn_image_read") {
        operations.push(name);
        expect(url).toBe(origin + "/rest/v1/rpc/" + name);
        expect(headers.get("authorization")).toBe(`Bearer ${token}`);
        expect(headers.get("apikey")).toBe(configuration.publishableKey);
        const { request } = z
          .object({ request: z.unknown() })
          .strict()
          .parse(JSON.parse(String(init.body)));
        expect(request).toEqual({ objectId: id(50001) });
        return reply(
          url,
          await query(
            `BEGIN;${claims()}SELECT public.${name}(${json(request)});COMMIT;`,
          ),
        );
      }
      operations.push("sign");
      expect(url).toBe(
        origin + "/storage/v1/object/sign/eb-images/" + id(50001),
      );
      expect(headers.get("authorization")).toBe(
        `Bearer ${configuration.secretKey}`,
      );
      expect(headers.get("apikey")).toBe(configuration.secretKey);
      expect(JSON.parse(String(init.body))).toEqual({ expiresIn: 60 });
      signedURL = `/object/sign/eb-images/${id(50001)}?token=a.${Buffer.from(JSON.stringify({ url: "eb-images/" + id(50001), exp: Math.floor(Date.now() / 1000) + 60 })).toString("base64url")}.c`;
      return reply(url, { signedURL });
    },
  });
  const images = createHostedPersonalImageDownload({
    connection,
    scope,
    configuration: {
      projectReference: configuration.projectReference,
      publishableKey: configuration.publishableKey,
      userId: id(1),
    },
    credentials: async () => ({ userId: id(1), accessToken: token }),
    now: Date.now,
    async fetch(url, init) {
      expect(init.credentials).toBe("omit");
      expect(init.cache).toBe("no-store");
      expect(init.redirect).toBe("error");
      if (url === origin + "/functions/v1/eb-images") {
        const response = await handler(new Request(url, init));
        Object.defineProperty(response, "url", { value: url });
        return response;
      }
      expect(url).toBe(origin + "/storage/v1" + signedURL);
      expect(new Headers(init.headers).get("authorization")).toBeNull();
      expect(new Headers(init.headers).get("apikey")).toBeNull();
      downloads++;
      const response = new Response(image.slice().buffer, {
        headers: { "content-type": "image/png" },
      });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  });
  const devicePreferences = {
    language: "es",
    formatLocale: "es-MX",
    theme: "dark",
    fontScale: 1.375,
  };
  const { value: result, release } = await captures.run(
    context,
    { operation: "begin", requestId: id(9001), devicePreferences },
    async (held) => {
      const rows = z
        .array(
          z.object({
            entity: z.enum(personalPortableKinds),
            payload: z.string(),
          }),
        )
        .parse(
          await query(
            `SELECT jsonb_agg(jsonb_build_object('entity',entity,'payload',payload) ORDER BY ordinal) FROM eb_private.personal_export_rows WHERE export_id='${held.capture.exportId}';`,
          ),
        );
      const grouped = new Map<(typeof personalPortableKinds)[number], string>();
      for (const row of rows)
        grouped.set(row.entity, (grouped.get(row.entity) ?? "") + row.payload);
      const plain = new Map(
        [...grouped].map(([kind, value]) => [
          kind,
          new TextEncoder().encode(value),
        ]),
      );
      expect([...plain.keys()].sort()).toEqual(
        [...personalPortableKinds].sort(),
      );
      const product = z
        .object({
          size_quantity: z.string(),
          pack_count: z.string(),
          name: z.string(),
        })
        .parse(JSON.parse(grouped.get("product-record")!));
      expect(product).toMatchObject({
        size_quantity: "123.12345678",
        pack_count: "9007199254740991",
        name: "Synthetic á🌲",
      });
      expect(grouped.get("user-settings")).toContain("es-MX");
      expect(grouped.get("user-settings")).toContain("1.375");
      // A live edit after capture cannot alter the archived snapshot.
      await database.sql(
        `UPDATE public.product_records SET name='Later synthetic edit' WHERE id='${id(50007)}';`,
      );
      const archive = new Map<string, Uint8Array>();
      let scratch = new Uint8Array(0),
        serial = 9100;
      const spool = await createPortablePartSpool({
        generationId: held.capture.exportId,
        signal: held.signal,
        storage: {
          async append(bytes, signal) {
            signal.throwIfAborted();
            const next = new Uint8Array(scratch.length + bytes.length);
            next.set(scratch);
            next.set(bytes, scratch.length);
            scratch = next;
          },
          async seal(signal) {
            signal.throwIfAborted();
            return {
              byteLength: scratch.length,
              async read(range, signal) {
                signal.throwIfAborted();
                return scratch.slice(range.offset, range.offset + range.length);
              },
            };
          },
        },
      });
      try {
        const manifest = await writePortablePersonalExport({
          held,
          material,
          spool,
          read: (request, signal) =>
            adapter.personalExports.execute(context, request, { signal }),
          download: (reference, signal) =>
            images.read(context, reference, { signal }),
          createId: () => id(serial++),
          async append(name, bytes, signal) {
            signal.throwIfAborted();
            expect(archive.has(name)).toBe(false);
            archive.set(name, bytes.slice());
          },
        });
        expect(manifest.contents).toEqual(held.capture.contents);
        return { held, plain, image, imageObjectId: id(50001), archive };
      } finally {
        spool.dispose();
        scratch.fill(0);
      }
    },
  );
  expect(release).toBe("confirmed");
  expect(operations).toEqual(["auth", "fn_image_pin", "sign", "fn_image_read"]);
  expect(downloads).toBe(1);
  expect(
    await query(`SELECT jsonb_build_object(
    'captures',(SELECT count(*) FROM eb_private.personal_export_sessions WHERE id='${result.held.capture.exportId}'),
    'rows',(SELECT count(*) FROM eb_private.personal_export_rows WHERE export_id='${result.held.capture.exportId}'),
    'capturePins',(SELECT count(*) FROM public.object_pins WHERE download_id='${result.held.capture.exportId}'),
    'receipts',(SELECT count(*) FROM eb_private.personal_export_receipts WHERE export_id='${result.held.capture.exportId}'))`),
  ).toEqual({ captures: 0, rows: 0, capturePins: 0, receipts: 1 });
  expect(await recoverPersonalExportFixture(result.archive, result)).toEqual({
    entries: 17,
    pages: 1,
    parts: 14,
    images: 1,
  });
});
