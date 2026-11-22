import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { z } from "zod";
import type { Page } from "@playwright/test";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createInstanceAdmissionHandler } from "../../packages/platform/src/server/instance-admission-handler.js";
import { createInstanceInvitationEmailHandler } from "../../packages/platform/src/server/instance-invitation-email-handler.js";
import { createInstanceEmailConfigurationHandler } from "../../packages/platform/src/server/instance-email-configuration-handler.js";
import { parseInstanceEmailConfigurationOperation } from "../../packages/core/src/instance-email-configuration.js";
import type { SmtpEmailEffects } from "../../packages/platform/src/server/email-smtp.js";
import {
  parseInstanceInvitationEmailRequest,
  instanceInvitationEmailReceiptSchema,
} from "../../packages/core/src/instance-invitation-email.js";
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
  "fn_instance_invitation_email_read",
  "fn_instance_member_lookup",
  "fn_instance_member_reset_issue",
  "fn_instance_member_reset_issue_read",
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
  let memberResetHandler: ((request: Request) => Promise<Response>) | undefined;
  let ownerRecoveryHandler:
    ((request: Request) => Promise<Response>) | undefined;
  let creates = 0,
    lose = false,
    loseLogout = false,
    loseInvitation = false,
    loseMemberReset = false,
    bootstrapReads = 0;
  const emailRequests: ReturnType<
      typeof parseInstanceInvitationEmailRequest
    >[] = [],
    emailMessages: unknown[] = [],
    emailResults: { status: number; body: unknown }[] = [];
  const activeEmail = new Set<Promise<Response>>();
  const configurationOperations: ReturnType<
    typeof parseInstanceEmailConfigurationOperation
  >[] = [];
  const configurationResults: { status: number; body: unknown }[] = [];
  let loseConfiguration = false;
  const smtpConfigurations: Parameters<
    SmtpEmailEffects["createTransport"]
  >[0][] = [];
  const providerAuthorizations: (string | null)[] = [];
  const activeLogout = new Set<Promise<Response>>();
  let logoutHold: {
    entered(): void;
    waiting: Promise<void>;
    release(): void;
  } | null = null;
  let emailCalls = 0,
    emailReads = 0,
    emailConfigured = true;
  let emailOutcome: "accepted" | "rejected" | "unknown" = "accepted";
  let emailLoss: "reserve" | "finish" | "browser" | "before" | null = null;
  let emailHold: {
    entered(): void;
    waiting: Promise<void>;
    release(): void;
  } | null = null;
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
      "fn_instance_invitation_email_reserve",
      "fn_instance_invitation_email_finish",
      "fn_secret_service_ready",
      "fn_instance_email_configuration_use",
      "fn_instance_email_configuration_status",
      "fn_instance_email_configuration_read",
      "fn_instance_email_configuration_set",
    ]);
    assert.ok(allowed.has(name));
    const args = ["fn_session_bootstrap", "fn_secret_service_ready"].includes(
      name,
    )
      ? ""
      : json(value);
    return z.strictObject({ status: z.number(), body: z.unknown() }).parse(
      await query(`BEGIN;
      SET LOCAL log_statement='none'; SET LOCAL log_min_duration_statement=-1;
      SET LOCAL log_min_duration_sample=-1; SET LOCAL log_transaction_sample_rate=0;
      SET LOCAL log_parameter_max_length_on_error=0; SET LOCAL pgaudit.log='none';
      SET LOCAL pgaudit.log_parameter='off'; SET LOCAL auto_explain.log_min_duration=-1;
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
  const emailConfiguration = {
    service: config,
    connection: browserConnection,
    appOrigin: "https://budget.example.test",
    provider: {
      provider: "resend",
      sender: "sender@example.test",
      apiKey: "re_synthetic",
      timeoutMs: 10000,
    },
  };
  const emailEffects = {
    now: Date.now,
    smtp: {
      resolve: async () => [{ address: "8.8.8.8", family: 4 }],
      createTransport(options) {
        smtpConfigurations.push(options);
        return {
          async sendMail(message) {
            emailCalls++;
            emailMessages.push(message);
            return {
              accepted: message.envelope?.to,
              rejected: [],
              response: "250 Synthetic accepted",
            };
          },
          close() {},
        };
      },
    } satisfies SmtpEmailEffects,
    async fetch(url: string, init: RequestInit) {
      let deliberateFailure = false;
      try {
        assert.equal(init.redirect, "error");
        if (url === "https://api.resend.com/emails") {
          const authorization = new Headers(init.headers).get("Authorization");
          assert.ok(
            ["Bearer re_synthetic", "Bearer re_browser_settings"].includes(
              authorization ?? "",
            ),
          );
          providerAuthorizations.push(authorization);
          emailCalls++;
          emailMessages.push(JSON.parse(String(init.body)));
          const held = emailHold;
          if (held) {
            held.entered();
            await held.waiting;
            if (emailHold === held) emailHold = null;
          }
          if (emailOutcome === "unknown") {
            deliberateFailure = true;
            throw new Error("Synthetic lost provider response");
          }
          return emailOutcome === "rejected"
            ? response(
                url,
                { name: "validation_error", message: "Synthetic rejection" },
                400,
              )
            : response(url, { id: randomUUID() });
        }
        assert.equal(new URL(url).origin, browserOrigin);
        const name = new URL(url).pathname.split("/").at(-1)!;
        assert.ok(
          [
            "fn_instance_admission_identity",
            "fn_instance_invitation_email_reserve",
            "fn_instance_invitation_email_finish",
            "fn_secret_service_ready",
            "fn_instance_email_configuration_use",
            "fn_instance_email_configuration_status",
            "fn_instance_email_configuration_read",
            "fn_instance_email_configuration_set",
          ].includes(name),
        );
        const headers = new Headers(init.headers),
          personal = [
            "fn_instance_admission_identity",
            "fn_instance_email_configuration_status",
            "fn_instance_email_configuration_read",
          ].includes(name);
        assert.equal(
          headers.get("apikey"),
          personal ? config.publishableKey : config.secretKey,
        );
        if (!personal) assert.equal(headers.get("authorization"), null);
        const input =
          name === "fn_secret_service_ready"
            ? undefined
            : z
                .strictObject({ request: z.unknown() })
                .parse(JSON.parse(String(init.body))).request;
        const result = await rpc(
          name,
          input,
          personal ? identity(headers) : null,
        );
        if (
          result.status === 200 &&
          ((emailLoss === "reserve" && name.endsWith("_reserve")) ||
            (emailLoss === "finish" && name.endsWith("_finish")))
        ) {
          emailLoss = null;
          deliberateFailure = true;
          throw new Error("Synthetic lost email transaction response");
        }
        return response(url, result.body, result.status);
      } catch (error) {
        if (!deliberateFailure)
          failures.push(error instanceof Error ? error.stack : error);
        throw error;
      }
    },
  };
  const emailHandler = createInstanceInvitationEmailHandler(
    emailConfiguration,
    emailEffects,
  );
  const unconfiguredEmailHandler = createInstanceInvitationEmailHandler(
    { service: config },
    emailEffects,
  );
  const configurationHandler = createInstanceEmailConfigurationHandler(
    emailConfiguration,
    emailEffects,
  );
  const unconfiguredConfigurationHandler =
    createInstanceEmailConfigurationHandler({ service: config }, emailEffects);
  return {
    configurationOperations,
    configurationResults,
    smtpConfigurations,
    providerAuthorizations,
    loseNextConfigurationReply() {
      loseConfiguration = true;
    },
    emailRequests,
    emailMessages,
    emailResults,
    emailCalls: () => emailCalls,
    emailReads: () => emailReads,
    setEmailOutcome(value: typeof emailOutcome) {
      emailOutcome = value;
    },
    setEmailConfigured(value: boolean) {
      emailConfigured = value;
    },
    loseNextEmailReply(value: "reserve" | "finish" | "browser" | "before") {
      emailLoss = value;
    },
    holdEmailProvider() {
      assert.equal(emailHold, null);
      let entered!: () => void, release!: () => void;
      const started = new Promise<void>((resolve) => {
          entered = resolve;
        }),
        waiting = new Promise<void>((resolve) => {
          release = resolve;
        });
      emailHold = { entered, waiting, release };
      return { started, release };
    },
    joins,
    results,
    invitationCommands,
    loseNextInvitationReply() {
      loseInvitation = true;
    },
    loseNextMemberResetReply() {
      loseMemberReset = true;
    },
    setMemberResetHandler(handler: (request: Request) => Promise<Response>) {
      memberResetHandler = handler;
    },
    setOwnerRecoveryHandler(handler: (request: Request) => Promise<Response>) {
      ownerRecoveryHandler = handler;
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
    holdNextLogout() {
      let entered!: () => void, release!: () => void;
      const started = new Promise<void>((resolve) => {
          entered = resolve;
        }),
        waiting = new Promise<void>((resolve) => {
          release = resolve;
        });
      logoutHold = { entered, waiting, release };
      return { started, release };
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
          if (url.pathname === "/functions/v1/instance-email-configuration") {
            assert.equal(request.headers.get("referer"), null);
            const operation = parseInstanceEmailConfigurationOperation(
              await request.clone().json(),
            );
            configurationOperations.push(operation);
            const pending = (
              emailConfigured
                ? configurationHandler
                : unconfiguredConfigurationHandler
            )(request);
            activeEmail.add(pending);
            try {
              const result = await pending;
              configurationResults.push({
                status: result.status,
                body: await result.clone().json(),
              });
              if (
                result.status === 200 &&
                loseConfiguration &&
                ["instance-email.configure", "instance-email.disable"].includes(
                  operation.command,
                )
              ) {
                loseConfiguration = false;
                return response(
                  request.url,
                  { message: "Synthetic lost configuration reply" },
                  503,
                );
              }
              return result;
            } finally {
              activeEmail.delete(pending);
            }
          }
          if (url.pathname === "/functions/v1/instance-owner-recovery") {
            assert.equal(request.headers.get("authorization"), null);
            assert.equal(request.headers.get("referer"), null);
            assert.ok(ownerRecoveryHandler, "Synthetic owner handler required");
            return ownerRecoveryHandler(request);
          }
          if (url.pathname === "/functions/v1/instance-member-reset") {
            assert.equal(request.headers.get("authorization"), null);
            assert.equal(request.headers.get("referer"), null);
            assert.ok(
              memberResetHandler,
              "Synthetic reset response handler required",
            );
            return memberResetHandler(request);
          }
          if (url.pathname === "/functions/v1/instance-invitation-email") {
            assert.equal(request.headers.get("referer"), null);
            emailRequests.push(
              parseInstanceInvitationEmailRequest(await request.clone().json()),
            );
            if (emailLoss === "before") {
              emailLoss = null;
              return response(
                request.url,
                { message: "Synthetic request interrupted before reservation" },
                503,
              );
            }
            const pending = (
              emailConfigured ? emailHandler : unconfiguredEmailHandler
            )(request);
            activeEmail.add(pending);
            try {
              const result = await pending,
                body: unknown = await result.clone().json();
              emailResults.push({ status: result.status, body });
              if (result.status === 200)
                instanceInvitationEmailReceiptSchema.parse(body);
              if (result.status === 200 && emailLoss === "browser") {
                emailLoss = null;
                return response(
                  request.url,
                  { message: "Synthetic lost email browser reply" },
                  503,
                );
              }
              return result;
            } finally {
              activeEmail.delete(pending);
            }
          }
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
            const complete = async () => {
              if (logoutHold) {
                logoutHold.entered();
                await logoutHold.waiting;
                logoutHold = null;
              }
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
            };
            const pending = complete();
            activeLogout.add(pending);
            try {
              return await pending;
            } finally {
              activeLogout.delete(pending);
            }
          }
          assert.ok(url.pathname.startsWith("/rest/v1/rpc/"));
          const name = publicNames.parse(url.pathname.split("/").at(-1));
          const body = z
            .strictObject({ request: z.unknown().optional() })
            .parse(await request.json());
          if (name === "fn_session_bootstrap") bootstrapReads += 1;
          if (name === "fn_instance_invitation_email_read") emailReads += 1;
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
          if (
            name === "fn_instance_member_reset_issue" &&
            result.status === 200 &&
            loseMemberReset
          ) {
            loseMemberReset = false;
            return response(
              request.url,
              { message: "Synthetic lost member reset grant reply" },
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
    async dispose() {
      logoutHold?.release();
      await Promise.allSettled([...activeLogout]);
      emailHold?.release();
      await Promise.allSettled([...activeEmail]);
      await database.dispose();
    },
  };
}
