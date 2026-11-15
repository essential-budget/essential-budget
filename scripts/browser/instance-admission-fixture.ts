import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { z } from "zod";
import type { Page } from "@playwright/test";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createInstanceAdmissionHandler } from "../../packages/platform/src/server/instance-admission-handler.js";
import { instanceInvitationTokenDigest } from "../../packages/platform/src/instance-invitation-digest.js";
import {
  parseInstanceAdmissionRequest,
  instanceAdmissionReceiptSchema,
} from "../../packages/core/src/instance-admission.js";
import { passwordSignInSchema } from "../../packages/core/src/hosted-connection.js";
import { hostedInvitationLink } from "../../packages/core/src/hosted-invitation-link.js";
import {
  authSession,
  browserConnection,
  browserOrigin,
} from "../../packages/platform/tests/browser-auth-fixture.js";
import { routeSyntheticRealtime } from "../../apps/web/tests/e2e/realtime-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "../tests/mutation-fixture.js";
import { gateways } from "./pwa-app-fixture.js";

export const admissionToken = "ab".repeat(32);
const admissionInvitationId = id(940);
export const admissionConnection = browserConnection;
const config = {
  projectReference: browserConnection.projectReference,
  publishableKey: browserConnection.publishableKey,
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 10000,
};
const createAuthSchema = z.strictObject({
  id: z.uuid(),
  email: z.email(),
  password: z.string(),
  email_confirm: z.literal(true),
  app_metadata: z.object({
    essential_budget_enrollment: z.strictObject({
      requestId: z.uuid(),
      invitationId: z.uuid(),
      instanceId: z.uuid(),
    }),
  }),
});
const publicNames = z.enum([
  "fn_session_bootstrap",
  "fn_budgets_read",
  "fn_home_dashboard_read",
  "fn_budget_navigation_read",
  "fn_changes_read",
  "fn_notifications_read",
  "fn_pending_budget_invitations_read",
  "fn_invitation_blocks_read",
  "fn_instance_invitations_read",
  "fn_instance_invitation_mutate",
]);
type Identity = { userId: string; sessionId: string };
function response(url: string, body: unknown, status = 200) {
  const value = new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-supabase-api-version": "2024-01-01",
      "access-control-expose-headers": "x-supabase-api-version",
    },
  });
  Object.defineProperty(value, "url", { value: url });
  return value;
}

/** Production admission and SQL with isolated synthetic Auth; no managed-service claim. */
export async function createAdmissionBrowserFixture() {
  const database = await DisposableDatabase.create();
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(
      fixture +
        `
      UPDATE auth.users SET email='member'||right(id::text,1)||'@example.test',email_confirmed_at=clock_timestamp();
      INSERT INTO public.invitations(id,token_digest,created_by,created_at,expires_at)
      VALUES('${admissionInvitationId}','${instanceInvitationTokenDigest(admissionToken)}','${id(1)}',clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour');`,
    );
  } catch (error) {
    await database.dispose();
    throw error;
  }
  const query = async (sql: string): Promise<unknown> => {
    const output = await database.sql("\\set QUIET on\n" + sql);
    assert.ok(output.length > 0, "Synthetic SQL must return JSON");
    return JSON.parse(output.split("\n").at(-1) ?? "null");
  };
  const passwords = new Map([
    [id(1), "administrator password"],
    [id(2), "existing password"],
    [id(3), "existing password"],
  ]);
  const sessions = new Map<string, Identity>();
  const joins: ReturnType<typeof parseInstanceAdmissionRequest>[] = [];
  const results: Array<{ status: number; body: unknown }> = [];
  const invitationCommands: unknown[] = [];
  const requests: string[] = [],
    failures: unknown[] = [];
  let creates = 0,
    lose = false,
    loseLogout = false,
    loseInvitation = false,
    bootstrapReads = 0;
  const claims = (identity: Identity) =>
    `SET LOCAL ROLE authenticated;SELECT set_config('request.jwt.claims',${json(
      {
        sub: z.uuid().parse(identity.userId),
        session_id: z.uuid().parse(identity.sessionId),
        role: "authenticated",
      },
    )}::text,true);`;
  const identity = (headers: Headers): Identity => {
    const authorization = headers.get("authorization") ?? "";
    const result = sessions.get(authorization.replace(/^Bearer /, ""));
    if (!result) throw new Error("Unknown synthetic Auth session");
    return result;
  };
  async function rpc(name: string, value: unknown, actor: Identity | null) {
    const allowed = new Set([
      ...publicNames.options,
      "fn_instance_invitation_enroll",
      "fn_instance_invitation_admit",
      "fn_instance_admission_identity",
    ]);
    assert.ok(allowed.has(name));
    const args = name === "fn_session_bootstrap" ? "" : json(value);
    return z.strictObject({ status: z.number(), body: z.unknown() }).parse(
      await query(`BEGIN;
      ${actor ? claims(actor) : "SET LOCAL ROLE service_role;"}
      DO $capture$ BEGIN BEGIN PERFORM set_config('synthetic.reply',jsonb_build_object('status',200,'body',public.${name}(${args}))::text,true);
      EXCEPTION WHEN OTHERS THEN PERFORM set_config('synthetic.reply',jsonb_build_object('status',CASE WHEN SQLSTATE='42501' THEN 403 ELSE 400 END,'body',jsonb_build_object('code',SQLSTATE,'message',SQLERRM))::text,true);END;END $capture$;
      SELECT current_setting('synthetic.reply');COMMIT;`),
    );
  }
  async function readAuth(target: string) {
    const userId = z.uuid().parse(target);
    return query(`SELECT COALESCE((SELECT jsonb_build_object('id',id,'email',email,'role','authenticated','email_confirmed_at',email_confirmed_at,'app_metadata',raw_app_meta_data)
      FROM auth.users WHERE id='${userId}'),'null'::jsonb);`);
  }
  const handler = createInstanceAdmissionHandler(config, {
    now: Date.now,
    async fetch(url, init) {
      try {
        assert.equal(new URL(url).origin, browserOrigin);
        assert.equal(init.redirect, "error");
        const path = new URL(url).pathname,
          headers = new Headers(init.headers);
        if (path.startsWith("/rest/v1/rpc/")) {
          const name = path.split("/").at(-1)!;
          assert.ok(
            [
              "fn_instance_invitation_enroll",
              "fn_instance_invitation_admit",
              "fn_instance_admission_identity",
            ].includes(name),
          );
          const personal = name === "fn_instance_admission_identity";
          assert.equal(
            headers.get("apikey"),
            personal ? config.publishableKey : config.secretKey,
          );
          if (!personal) assert.equal(headers.get("authorization"), null);
          const body = z
            .strictObject({ request: z.unknown() })
            .parse(JSON.parse(String(init.body))).request;
          const result = await rpc(
            name,
            body,
            personal ? identity(headers) : null,
          );
          return response(url, result.body, result.status);
        }
        assert.equal(
          headers.get("authorization"),
          "Bearer " + config.secretKey,
        );
        if (path === "/auth/v1/admin/users" && init.method === "POST") {
          creates += 1;
          const body = createAuthSchema.parse(JSON.parse(String(init.body)));
          if (
            await query(
              `SELECT to_jsonb(EXISTS(SELECT 1 FROM auth.users WHERE lower(email)=${json(body.email)}#>>'{}'));`,
            )
          )
            return response(url, { error_code: "email_exists" }, 422);
          // Synthetic Auth substitute only; application code never writes managed Auth tables.
          await database.sql(`INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data)
          VALUES('${body.id}',${json(body.email)}#>>'{}',clock_timestamp(),${json(body.app_metadata)});`);
          passwords.set(body.id, body.password);
          return response(url, await readAuth(body.id));
        }
        assert.equal(init.method, "GET");
        assert.ok(path.startsWith("/auth/v1/admin/users/"));
        const user = await readAuth(path.slice("/auth/v1/admin/users/".length));
        return user === null
          ? response(url, { error_code: "user_not_found" }, 404)
          : response(url, user);
      } catch (error) {
        failures.push(error instanceof Error ? error.stack : error);
        throw error;
      }
    },
  });
  return {
    joins,
    results,
    invitationCommands,
    loseNextInvitationReply() {
      loseInvitation = true;
    },
    requests,
    failures,
    query,
    creates: () => creates,
    bootstrapReads: () => bootstrapReads,
    loseNextReply() {
      lose = true;
    },
    loseNextLogout() {
      loseLogout = true;
    },
    async retire(kind: "expired" | "revoked" | "used") {
      const changes = {
        expired:
          "created_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour'",
        revoked: "revoked_at=clock_timestamp()",
        used: `accepted_at=clock_timestamp(),accepted_by='${id(2)}'`,
      };
      await database.sql(
        `UPDATE public.invitations SET ${changes[kind]} WHERE id='${admissionInvitationId}';`,
      );
    },
    link(appOrigin: string) {
      return hostedInvitationLink(
        {
          version: 1,
          connection: browserConnection,
          invitationId: admissionInvitationId,
          token: admissionToken,
        },
        appOrigin,
      );
    },
    async connect(page: Page) {
      await routeSyntheticRealtime(page.context());
      const gateway = gateways.get(page.context());
      if (!gateway) throw new Error("Synthetic gateway missing");
      gateway.handle(async (request) => {
        try {
          const url = new URL(request.url);
          assert.equal(url.origin, browserOrigin);
          assert.equal(
            request.headers.get("apikey"),
            browserConnection.publishableKey,
          );
          requests.push(url.pathname);
          if (url.pathname === "/functions/v1/instance-admission") {
            assert.equal(request.headers.get("referer"), null);
            joins.push(
              parseInstanceAdmissionRequest(await request.clone().json()),
            );
            const result = await handler(request),
              body: unknown = await result.clone().json();
            results.push({ status: result.status, body });
            if (result.status === 200)
              instanceAdmissionReceiptSchema.parse(body);
            if (result.status === 200 && lose) {
              lose = false;
              return response(
                request.url,
                { message: "Synthetic lost committed reply" },
                503,
              );
            }
            return result;
          }
          if (url.pathname === "/auth/v1/token") {
            const login = passwordSignInSchema
              .extend({ gotrue_meta_security: z.strictObject({}) })
              .parse(await request.json());
            const user = z
              .strictObject({ id: z.uuid(), email: z.email() })
              .nullable()
              .parse(
                await query(
                  `SELECT COALESCE((SELECT jsonb_build_object('id',id,'email',email) FROM auth.users WHERE lower(email)=${json(login.email.toLowerCase())}#>>'{}'),'null'::jsonb);`,
                ),
              );
            if (!user || passwords.get(user.id) !== login.password)
              return response(
                request.url,
                {
                  code: "invalid_credentials",
                  msg: "Synthetic credentials refused",
                },
                400,
              );
            const sessionId = randomUUID();
            await database.sql(
              `INSERT INTO auth.sessions(id,user_id) VALUES('${sessionId}','${user.id}');`,
            );
            const session = authSession(
              browserConnection.projectReference,
              user.id,
              sessionId,
            );
            session.user.email = user.email;
            sessions.set(session.access_token, { userId: user.id, sessionId });
            return response(request.url, session);
          }
          if (url.pathname === "/auth/v1/logout") {
            const actor = identity(request.headers);
            if (loseLogout) {
              loseLogout = false;
              return response(
                request.url,
                { message: "Synthetic unavailable revocation" },
                503,
              );
            }
            await database.sql(
              `DELETE FROM auth.sessions WHERE id='${z.uuid().parse(actor.sessionId)}';`,
            );
            return response(request.url, null, 204);
          }
          assert.ok(url.pathname.startsWith("/rest/v1/rpc/"));
          const name = publicNames.parse(url.pathname.split("/").at(-1));
          const body = z
            .strictObject({ request: z.unknown().optional() })
            .parse(await request.json());
          if (name === "fn_session_bootstrap") bootstrapReads += 1;
          if (name === "fn_instance_invitation_mutate")
            invitationCommands.push(body.request);
          const result = await rpc(
            name,
            body.request,
            identity(request.headers),
          );
          if (
            name === "fn_instance_invitation_mutate" &&
            result.status === 200 &&
            loseInvitation
          ) {
            loseInvitation = false;
            return response(
              request.url,
              { message: "Synthetic lost invitation reply" },
              503,
            );
          }
          return response(request.url, result.body, result.status);
        } catch (error) {
          failures.push(error);
          throw error;
        }
      });
    },
    async counts() {
      return query(`SELECT jsonb_build_object('enrollments',(SELECT count(*) FROM eb_private.instance_invitation_enrollments),
        'users',(SELECT count(*) FROM auth.users),'members',(SELECT count(*) FROM public.instance_members),
        'budgetAccess',(SELECT count(*) FROM public.budget_access),'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE command='instance-invitation.admit'));`);
    },
    dispose: () => database.dispose(),
  };
}
