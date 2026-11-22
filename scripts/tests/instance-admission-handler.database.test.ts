import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { instanceAdmissionReceiptSchema } from "../../packages/core/src/instance-admission.js";
import { createInstanceAdmissionHandler } from "../../packages/platform/src/server/instance-admission-handler.js";
import { instanceInvitationTokenDigest } from "../../packages/platform/src/instance-invitation-digest.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";
const config = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 10000,
};
const origin = `https://${config.projectReference}.supabase.co`,
  token = "ab".repeat(32);
const requestBody = {
  command: "instance-invitation.join",
  kind: "create-account",
  requestId: id(2700),
  invitationId: id(940),
  token,
  email: "new@example.test",
  password: "synthetic original password",
};
const existingBody = {
  command: requestBody.command,
  kind: "existing-account",
  requestId: requestBody.requestId,
  invitationId: requestBody.invitationId,
  token,
};
const createBodySchema = z.strictObject({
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
function reply(url: string, body: unknown, status = 200) {
  const response = Response.json(body, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
function request(body: unknown = requestBody) {
  return new Request(origin + "/functions/v1/instance-admission", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer synthetic.user.signature",
    },
    body: JSON.stringify(body),
  });
}
describe("protected handler against real admission transactions", () => {
  let database: DisposableDatabase;
  beforeEach(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(
      fixture +
        `UPDATE auth.users SET email='member'||right(id::text,1)||'@example.test',email_confirmed_at=clock_timestamp();
   INSERT INTO public.invitations(id,token_digest,created_by,created_at,expires_at) VALUES('${requestBody.invitationId}','${instanceInvitationTokenDigest(token)}','${id(1)}',clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour');`,
    );
  });
  afterEach(async () => {
    if (database) await database.dispose();
  });
  const query = async (expression: string): Promise<unknown> =>
    JSON.parse(
      await database.sql(
        `SELECT COALESCE(to_jsonb(${expression}),'null'::jsonb);`,
      ),
    );
  const userId = async () =>
    z
      .uuid()
      .parse(
        await query(
          "(SELECT to_jsonb(user_id) FROM eb_private.instance_invitation_enrollments)",
        ),
      );
  function setup(
    options: {
      lose?: "enrollment" | "creation" | "admission";
      beforeFinalize?: () => Promise<void>;
    } = {},
  ) {
    let lost = false,
      createCount = 0;
    const passwords = new Map<string, string>(),
      calls: string[] = [];
    const fetch = async (url: string, init: RequestInit): Promise<Response> => {
      expect(new Headers(init.headers).get("apikey")).toBe(
        url.endsWith("fn_instance_admission_identity")
          ? config.publishableKey
          : config.secretKey,
      );
      expect(init.redirect).toBe("error");
      calls.push(`${init.method} ${url.slice(origin.length)}`);
      const name = new Map([
        [
          "/rest/v1/rpc/fn_instance_invitation_enroll",
          "fn_instance_invitation_enroll",
        ],
        [
          "/rest/v1/rpc/fn_instance_invitation_admit",
          "fn_instance_invitation_admit",
        ],
        [
          "/rest/v1/rpc/fn_instance_admission_identity",
          "fn_instance_admission_identity",
        ],
      ]).get(url.slice(origin.length));
      if (name) {
        if (name === "fn_instance_invitation_admit")
          await options.beforeFinalize?.();
        const body: unknown = JSON.parse(String(init.body)),
          input = z.strictObject({ request: z.unknown() }).parse(body).request;
        const result = z
          .object({ status: z.number(), body: z.unknown() })
          .parse(
            JSON.parse(
              (
                await database.sql(`\\set QUIET on\nBEGIN;
      ${name === "fn_instance_admission_identity" ? claims(3) : "SET LOCAL ROLE service_role;"}
      DO $gateway$ BEGIN BEGIN PERFORM set_config('synthetic.reply',jsonb_build_object('status',200,'body',public.${name}(${json(input)}))::text,true);
      EXCEPTION WHEN OTHERS THEN PERFORM set_config('synthetic.reply',jsonb_build_object('status',CASE WHEN SQLSTATE='42501' THEN 403 ELSE 400 END,'body',jsonb_build_object('code',SQLSTATE,'message',SQLERRM))::text,true);END;END $gateway$;
      SELECT current_setting('synthetic.reply');COMMIT;`)
              )
                .split("\n")
                .at(-1) ?? "",
            ),
          );
        if (
          !lost &&
          result.status === 200 &&
          ((name === "fn_instance_invitation_enroll" &&
            options.lose === "enrollment") ||
            (name === "fn_instance_invitation_admit" &&
              options.lose === "admission"))
        ) {
          lost = true;
          throw new Error("Synthetic lost committed RPC reply");
        }
        return reply(url, result.body, result.status);
      }
      expect(new Headers(init.headers).get("Authorization")).toBe(
        `Bearer ${config.secretKey}`,
      );
      if (url === origin + "/auth/v1/admin/users" && init.method === "POST") {
        createCount++;
        const body = createBodySchema.parse(JSON.parse(String(init.body)));
        // Synthetic Auth substitute only. Application migrations never write managed Auth rows.
        if (
          await query(
            `EXISTS(SELECT 1 FROM auth.users WHERE lower(email)=${json(body.email)}#>>'{}')`,
          )
        )
          return reply(url, { error_code: "email_exists" }, 422);
        await database.sql(
          `INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data) VALUES('${body.id}',${json(body.email)}#>>'{}',clock_timestamp(),${json(body.app_metadata)});`,
        );
        passwords.set(body.id, body.password);
        if (options.lose === "creation" && !lost) {
          lost = true;
          throw new Error("Synthetic lost Auth creation reply");
        }
        return reply(url, await readAuth(body.id));
      }
      const target = url.slice((origin + "/auth/v1/admin/users/").length);
      expect(init.method).toBe("GET");
      const user = await readAuth(z.uuid().parse(target));
      return user === null
        ? reply(url, { error_code: "user_not_found" }, 404)
        : reply(url, user);
    };
    async function readAuth(target: string) {
      return query(
        `(SELECT jsonb_build_object('id',id,'email',email,'role','authenticated','email_confirmed_at',email_confirmed_at,'app_metadata',raw_app_meta_data) FROM auth.users WHERE id='${target}')`,
      );
    }
    return {
      handler: createInstanceAdmissionHandler(config, { fetch, now: Date.now }),
      calls,
      passwords,
      creates: () => createCount,
    };
  }
  it("creates the exact reserved account and atomically grants only instance membership", async () => {
    const h = setup(),
      response = await h.handler(request());
    expect(response.status).toBe(200);
    const receipt = instanceAdmissionReceiptSchema.parse(await response.json());
    expect(receipt.actorId).toBe(await userId());
    expect(receipt.membershipCreated).toBe(true);
    expect(
      await query(
        `jsonb_build_array((SELECT count(*) FROM auth.users),(SELECT count(*) FROM public.instance_members),(SELECT count(*) FROM public.budget_access),(SELECT count(*) FROM public.access_audit WHERE action='accept'),(SELECT count(*) FROM public.mutation_receipts),(SELECT accepted_by='${receipt.actorId}' FROM public.invitations))`,
      ),
    ).toEqual([7, 6, 4, 1, 1, true]);
    expect(h.creates()).toBe(1);
  });
  it.each(["enrollment", "creation", "admission"] as const)(
    "reconciles a lost %s response without another identity or grant",
    async (lose) => {
      const h = setup({ lose }),
        first = await h.handler(request());
      expect(first.status).toBe(lose === "creation" ? 200 : 503);
      const reserved = await userId();
      const second = await h.handler(request());
      expect(second.status).toBe(200);
      expect(
        instanceAdmissionReceiptSchema.parse(await second.json()).actorId,
      ).toBe(reserved);
      expect(h.creates()).toBe(1);
      expect(
        await query(
          "jsonb_build_array((SELECT count(*) FROM eb_private.instance_invitation_enrollments),(SELECT count(*) FROM auth.users),(SELECT count(*) FROM public.instance_members),(SELECT count(*) FROM public.access_audit WHERE action='accept'),(SELECT count(*) FROM public.mutation_receipts))",
        ),
      ).toEqual([1, 7, 6, 1, 1]);
    },
  );
  it("never changes the original password when reconciling with different transient input", async () => {
    const h = setup();
    expect((await h.handler(request())).status).toBe(200);
    const target = await userId();
    expect(
      (
        await h.handler(
          request({
            ...requestBody,
            password: "synthetic replacement password",
          }),
        )
      ).status,
    ).toBe(200);
    expect(h.passwords.get(target)).toBe(requestBody.password);
    expect(h.creates()).toBe(1);
  });
  it("refuses an existing email without touching the existing account", async () => {
    const h = setup(),
      response = await h.handler(
        request({ ...requestBody, email: "member3@example.test" }),
      );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "duplicate_identity" });
    expect(
      await query(
        "jsonb_build_array((SELECT count(*) FROM auth.users),(SELECT count(*) FROM public.instance_members),(SELECT count(*) FROM public.mutation_receipts))",
      ),
    ).toEqual([6, 5, 0]);
    expect(h.passwords.size).toBe(0);
  });
  it("uses a current nonmember session to join without an administrative Auth operation", async () => {
    const h = setup(),
      response = await h.handler(request(existingBody));
    expect(response.status).toBe(200);
    expect(
      instanceAdmissionReceiptSchema.parse(await response.json()),
    ).toMatchObject({ actorId: id(3), membershipCreated: true });
    expect(h.creates()).toBe(0);
    expect(h.calls).toHaveLength(2);
    expect(
      await query(
        "(SELECT count(*) FROM eb_private.instance_invitation_enrollments)",
      ),
    ).toBe(0);
  });
  it.each(["revocation", "issuer-loss", "expiry"] as const)(
    "keeps the created account unjoined after %s during setup",
    async (kind) => {
      const operations = {
        revocation:
          "UPDATE public.invitations SET revoked_at=clock_timestamp();",
        "issuer-loss": `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
        expiry:
          "UPDATE public.invitations SET expires_at=clock_timestamp()-interval '1 second';",
      };
      const h = setup({
          beforeFinalize: async () => {
            await database.sql(operations[kind]);
          },
        }),
        response = await h.handler(request());
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "denied" });
      const target = await userId();
      expect(
        await query(
          `jsonb_build_array((SELECT count(*) FROM auth.users WHERE id='${target}'),(SELECT count(*) FROM public.instance_members WHERE user_id='${target}'),(SELECT count(*) FROM public.mutation_receipts))`,
        ),
      ).toEqual([1, 0, 0]);
    },
  );
  it("rechecks the existing user session after the gateway self-read", async () => {
    const h = setup({
        beforeFinalize: async () => {
          await database.sql(
            `DELETE FROM auth.sessions WHERE id='${id(103)}';`,
          );
        },
      }),
      response = await h.handler(request(existingBody));
    expect(response.status).toBe(401);
    expect(
      await query(
        `jsonb_build_array((SELECT count(*) FROM public.instance_members WHERE user_id='${id(3)}'),(SELECT accepted_at IS NULL FROM public.invitations))`,
      ),
    ).toEqual([0, true]);
  });
  it("returns historical acceptance without restoring subsequently removed membership", async () => {
    const h = setup(),
      first = await (await h.handler(request())).json(),
      target = await userId();
    await database.sql(
      `DELETE FROM public.instance_members WHERE user_id='${target}';`,
    );
    const response = await h.handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(first);
    expect(
      await query(
        `(SELECT count(*) FROM public.instance_members WHERE user_id='${target}')`,
      ),
    ).toBe(0);
    expect(h.creates()).toBe(1);
  });
});
