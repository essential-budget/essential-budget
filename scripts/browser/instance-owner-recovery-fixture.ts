import assert from "node:assert/strict";
import { z } from "zod";
import { createInstanceOwnerRecoveryHandler } from "../../packages/platform/src/server/instance-owner-recovery-handler.js";
import { parseInstanceOwnerRecoveryRequest } from "../../packages/core/src/instance-owner-recovery.js";
import {
  createAdmissionBrowserFixture,
  admissionConnection,
} from "./instance-admission-fixture.js";
import { json } from "../tests/mutation-fixture.js";

export const ownerManagementProof = "synthetic-transient-proof";
/** Actual protected handler and disposable grant SQL; Management replies remain controlled. */
export async function createOwnerRecoveryBrowserFixture() {
  const base = await createAdmissionBrowserFixture(),
    projectReference = admissionConnection.projectReference,
    origin = `https://${projectReference}.supabase.co`,
    secretKey = "sb_secret_" + "s".repeat(32),
    project = `https://api.supabase.com/v1/projects/${projectReference}`;
  const ownerRequests: ReturnType<typeof parseInstanceOwnerRecoveryRequest>[] =
      [],
    rpcRequests: string[] = [],
    managementProofs: string[] = [],
    active = new Set<Promise<Response>>();
  let lose = false,
    hold: { started(): void; waiting: Promise<void>; release(): void } | null =
      null;
  function reply(url: string, body: unknown, status = 200) {
    const result = Response.json(body, {
      status,
      headers: { "cache-control": "no-store" },
    });
    Object.defineProperty(result, "url", { value: url });
    return result;
  }
  const handler = createInstanceOwnerRecoveryHandler(
    {
      projectReference,
      publishableKey: admissionConnection.publishableKey,
      timeoutMs: 10000,
    },
    {
      now: Date.now,
      async fetch(url, init) {
        const headers = new Headers(init.headers);
        if (url === project || url === project + "/api-keys?reveal=true") {
          const proof = headers.get("authorization");
          if (
            proof !== `Bearer ${ownerManagementProof}` &&
            proof !== "Bearer replacement-proof"
          )
            return reply(url, {}, 403);
          managementProofs.push(proof);
          return reply(
            url,
            url === project
              ? { ref: projectReference, status: "ACTIVE_HEALTHY" }
              : [{ type: "secret", api_key: secretKey }],
          );
        }
        assert.equal(headers.get("apikey"), secretKey);
        const allowed = ["lookup", "issue", "read"].map(
          (operation) =>
            origin + "/rest/v1/rpc/fn_instance_owner_recovery_" + operation,
        );
        assert.ok(allowed.includes(url));
        rpcRequests.push(url);
        const name = url.slice(url.lastIndexOf("/") + 1),
          value = z
            .strictObject({ request: z.unknown() })
            .parse(JSON.parse(String(init.body)));
        const output = z
          .strictObject({ status: z.number(), body: z.unknown() })
          .parse(
            await base.query(`BEGIN;SET LOCAL ROLE service_role;
        DO $capture$ BEGIN BEGIN PERFORM set_config('synthetic.reply',jsonb_build_object('status',200,'body',public.${name}(${json(value.request)}))::text,true);
        EXCEPTION WHEN OTHERS THEN PERFORM set_config('synthetic.reply',jsonb_build_object('status',CASE WHEN SQLSTATE='42501' THEN 403 ELSE 400 END,'body',jsonb_build_object('code',SQLSTATE,'message',SQLERRM))::text,true);END;END $capture$;
        SELECT current_setting('synthetic.reply');COMMIT;`),
          );
        return reply(url, output.body, output.status);
      },
    },
  );
  base.setOwnerRecoveryHandler(async (request) => {
    const parsed = parseInstanceOwnerRecoveryRequest(
      await request.clone().json(),
      projectReference,
    );
    ownerRequests.push(parsed);
    const execute = async () => {
      const result = await handler(request);
      if (
        parsed.command === "instance-owner-recovery.issue" &&
        result.status === 200
      ) {
        if (hold) {
          hold.started();
          await hold.waiting;
          hold = null;
        }
        if (lose) {
          lose = false;
          return reply(request.url, {}, 503);
        }
      }
      return result;
    };
    const pending = execute();
    active.add(pending);
    try {
      return await pending;
    } finally {
      active.delete(pending);
    }
  });
  return {
    ...base,
    ownerRequests,
    rpcRequests,
    managementProofs,
    loseNextOwnerReply() {
      lose = true;
    },
    holdNextOwnerReply() {
      let entered!: () => void, release!: () => void;
      const started = new Promise<void>((resolve) => {
          entered = resolve;
        }),
        waiting = new Promise<void>((resolve) => {
          release = resolve;
        });
      hold = { started: entered, waiting, release };
      return { started, release };
    },
    async dispose() {
      hold?.release();
      await Promise.allSettled([...active]);
      await base.dispose();
    },
  };
}
