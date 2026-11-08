import { expect } from "@playwright/test";
import { z } from "zod";
import type { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createRestoreImageHandler } from "../../packages/platform/src/server/restore-image-handler.js";
import { auth } from "../tests/portable-restore-fixture.js";
import { json } from "../tests/mutation-fixture.js";

const names = z.enum([
  "fn_restore_stage",
  "fn_restore_commit",
  "fn_restore_result",
  "fn_restore_admission",
  "fn_restore_image_prepare",
  "fn_restore_image_confirm",
  "fn_restore_image_attest",
]);
const replySchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), value: z.unknown() }),
  z.object({
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string() }),
  }),
]);
/** Native HTTP with actual SQL roles and production image verification. Only
 * immutable object storage and the scheduler wakeup are synthetic test peers. */
export function createRestoreUiFixture(input: {
  database: DisposableDatabase;
  configuration: {
    projectReference: string;
    publishableKey: string;
    secretKey: string;
  };
  token: string;
  loseCommit: boolean;
}) {
  const origin = `https://${input.configuration.projectReference}.supabase.co`,
    stored = new Map<string, Uint8Array<ArrayBuffer>>();
  const requests: unknown[] = [],
    failures: unknown[] = [];
  const refusals: Array<{
    name: string;
    operation: string | undefined;
    code: string;
    message: string;
  }> = [];
  let loseCommit = input.loseCommit,
    refuseAdmission = false,
    commits = 0;
  async function rpc(
    name: z.infer<typeof names>,
    value: unknown,
    service = false,
  ) {
    const output = await input.database.sql(`\\set QUIET on
      BEGIN;${service ? "" : auth()}SET LOCAL ROLE ${service ? "service_role" : "authenticated"};
      DO $capture$ DECLARE value jsonb; state text; message text; BEGIN
        BEGIN value:=to_jsonb(public.${name}(${json(value)}));
          PERFORM set_config('synthetic.restore_result',jsonb_build_object('ok',true,'value',value)::text,true);
        EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE,message=MESSAGE_TEXT;
          PERFORM set_config('synthetic.restore_result',jsonb_build_object('ok',false,'error',jsonb_build_object('code',state,'message',message))::text,true);
        END;
      END $capture$;
      SELECT current_setting('synthetic.restore_result');COMMIT;`);
    const result = replySchema.parse(
      JSON.parse(output.split("\n").at(-1) ?? "null"),
    );
    if (!result.ok) {
      const descriptor = z
        .object({ operation: z.string().optional() })
        .safeParse(value);
      refusals.push({
        name,
        operation: descriptor.success ? descriptor.data.operation : undefined,
        ...result.error,
      });
    }
    return result.ok
      ? Response.json(result.value)
      : Response.json(result.error, {
          status: result.error.code === "42501" ? 403 : 400,
        });
  }
  const handler = createRestoreImageHandler(input.configuration, {
    now: Date.now,
    async fetch(url, init) {
      try {
        expect(init.redirect).toBe("error");
        const parsed = new URL(url),
          headers = new Headers(init.headers);
        expect(parsed.origin).toBe(origin);
        let response: Response;
        if (parsed.pathname.startsWith("/rest/v1/rpc/")) {
          const name = names.parse(parsed.pathname.split("/").at(-1)),
            service = name === "fn_restore_image_attest";
          expect(headers.get("apikey")).toBe(
            service
              ? input.configuration.secretKey
              : input.configuration.publishableKey,
          );
          expect(headers.get("authorization")).toBe(
            service ? null : "Bearer " + input.token,
          );
          response = await rpc(
            name,
            z
              .object({ request: z.unknown() })
              .strict()
              .parse(JSON.parse(String(init.body))).request,
            service,
          );
        } else {
          expect(headers.get("apikey")).toBe(input.configuration.secretKey);
          expect(headers.has("authorization")).toBe(false);
          const objectId = z.uuid().parse(parsed.pathname.split("/").at(-1));
          expect(parsed.pathname).toBe(
            `/storage/v1/object/${init.method === "GET" ? "authenticated/" : ""}eb-images/${objectId}`,
          );
          if (init.method === "GET") {
            const bytes = stored.get(objectId);
            response = bytes
              ? new Response(bytes.slice().buffer, {
                  headers: { "content-type": "image/png" },
                })
              : Response.json({ code: "NoSuchKey" }, { status: 404 });
          } else {
            expect(init.method).toBe("POST");
            expect(headers.get("x-upsert")).toBe("false");
            expect(stored.has(objectId)).toBe(false);
            const bytes = new Uint8Array(
              await new Response(init.body).arrayBuffer(),
            );
            stored.set(objectId, bytes);
            response = Response.json({ Key: `eb-images/${objectId}` });
          }
        }
        Object.defineProperty(response, "url", { value: url });
        return response;
      } catch (error) {
        failures.push(error);
        throw error;
      }
    },
  });
  return {
    requests,
    failures,
    refusals,
    stored,
    commits: () => commits,
    refuseNextAdmission() {
      refuseAdmission = true;
      loseCommit = false;
    },
    async handle(request: Request): Promise<Response | undefined> {
      const url = new URL(request.url);
      if (url.pathname === "/functions/v1/eb-restore-image")
        return handler(request);
      if (!url.pathname.startsWith("/rest/v1/rpc/")) return;
      const parsed = names.safeParse(url.pathname.split("/").at(-1));
      if (!parsed.success) return;
      expect(parsed.data).not.toBe("fn_restore_image_attest");
      expect(request.headers.get("authorization")).toBe(
        "Bearer " + input.token,
      );
      const value = z
        .object({ request: z.unknown() })
        .strict()
        .parse(await request.json()).request;
      requests.push({ name: parsed.data, request: value });
      if (parsed.data === "fn_restore_result") {
        await input.database.sql("SELECT eb_private.fn_restore_job_tick();");
        await input.database.sql("SELECT eb_private.fn_restore_job_tick();");
      }
      if (parsed.data === "fn_restore_commit") {
        commits++;
        if (refuseAdmission) {
          refuseAdmission = false;
          return Response.json(
            { code: "503", message: "Synthetic failure before admission" },
            { status: 503 },
          );
        }
      }
      const result = await rpc(parsed.data, value);
      if (parsed.data === "fn_restore_commit") {
        if (loseCommit && result.ok) {
          loseCommit = false;
          return Response.json(
            { code: "503", message: "Synthetic lost admission response" },
            { status: 503 },
          );
        }
      }
      return result;
    },
  };
}
