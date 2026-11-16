import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createInstanceInvitationEmailHandler } from "../../packages/platform/src/server/instance-invitation-email-handler.js";
import { instanceInvitationTokenDigest } from "../../packages/platform/src/instance-invitation-digest.js";
import { instanceInvitationEmailReceiptSchema } from "../../packages/core/src/instance-invitation-email.js";
import { createHostedInstanceInvitationEmail } from "../../packages/platform/src/hosted-instance-invitation-email.js";
import { createBrowserInstanceInvitationEmailJournal } from "../../packages/platform/src/instance-invitation-email-journal.js";
import { createInstanceInvitationEmailSession } from "../../packages/platform/src/instance-invitation-email-session.js";
import { storageFixture } from "../../packages/platform/tests/instance-admission-browser-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";
const service = {
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
  timeoutMs: 10000,
};
const origin = `https://${service.projectReference}.supabase.co`,
  token = "ab".repeat(32);
const body = {
  command: "instance-invitation.email",
  requestId: id(2700),
  invitationId: id(930),
  expectedVersion: 1,
  recipient: "member@example.test",
  language: "es",
  token,
};
const config = {
  service,
  connection: {
    id: id(940),
    name: "Synthetic group",
    projectReference: service.projectReference,
    publishableKey: service.publishableKey,
  },
  appOrigin: "https://budget.example.test",
  provider: {
    provider: "resend",
    sender: "sender@example.test",
    apiKey: "re_synthetic",
    timeoutMs: 10000,
  },
};
function reply(url: string, value: unknown, status = 200) {
  const response = Response.json(value, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
function request(input: unknown = body) {
  return new Request(origin + "/functions/v1/instance-invitation-email", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer synthetic.user.signature",
    },
    body: JSON.stringify(input),
  });
}
describe("invitation email handler with real reservation transactions", () => {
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
        `UPDATE auth.users SET email='member'||right(id::text,1)||'@example.test',email_confirmed_at=clock_timestamp();INSERT INTO public.invitations(id,token_digest,created_by,created_at,expires_at) VALUES('${body.invitationId}','${instanceInvitationTokenDigest(token)}','${id(1)}',date_trunc('milliseconds',clock_timestamp())-interval '1 hour',date_trunc('milliseconds',clock_timestamp())+interval '1 hour');`,
    );
  });
  afterEach(async () => {
    if (database) await database.dispose();
  });
  const query = async (expression: string): Promise<unknown> =>
    JSON.parse(
      await database.sql(
        `SELECT coalesce(to_jsonb(${expression}),'null'::jsonb);`,
      ),
    );
  function setup(
    options: {
      lose?: "reserve" | "finish";
      outcome?: "accepted" | "rejected" | "unknown";
      actor?: number;
      beforeReserve?: () => Promise<void>;
      afterSend?: () => Promise<void>;
    } = {},
  ) {
    let sends = 0,
      lost = false;
    const messages: unknown[] = [];
    const fetch = async (url: string, init: RequestInit): Promise<Response> => {
      expect(init.redirect).toBe("error");
      if (url === "https://api.resend.com/emails") {
        sends++;
        messages.push(JSON.parse(String(init.body)));
        expect(new Headers(init.headers).get("Authorization")).toBe(
          "Bearer re_synthetic",
        );
        await options.afterSend?.();
        if (options.outcome === "unknown")
          throw new Error("Synthetic lost provider reply");
        return options.outcome === "rejected"
          ? reply(url, { name: "validation_error", message: "synthetic" }, 400)
          : reply(url, { id: id(950) });
      }
      const name = new Map([
        [
          origin + "/rest/v1/rpc/fn_instance_admission_identity",
          "fn_instance_admission_identity",
        ],
        [
          origin + "/rest/v1/rpc/fn_instance_invitation_email_reserve",
          "fn_instance_invitation_email_reserve",
        ],
        [
          origin + "/rest/v1/rpc/fn_instance_invitation_email_finish",
          "fn_instance_invitation_email_finish",
        ],
      ]).get(url);
      if (!name) throw new Error("Unexpected synthetic destination");
      if (name.endsWith("_reserve")) await options.beforeReserve?.();
      expect(new Headers(init.headers).get("apikey")).toBe(
        name === "fn_instance_admission_identity"
          ? service.publishableKey
          : service.secretKey,
      );
      const input = z
        .strictObject({ request: z.unknown() })
        .parse(JSON.parse(String(init.body))).request;
      const result = z.object({ status: z.number(), body: z.unknown() }).parse(
        JSON.parse(
          (
            await database.sql(`\\set QUIET on\nBEGIN;${name === "fn_instance_admission_identity" ? claims(options.actor ?? 1) : "SET LOCAL ROLE service_role;"}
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
        ((name.endsWith("_reserve") && options.lose === "reserve") ||
          (name.endsWith("_finish") && options.lose === "finish"))
      ) {
        lost = true;
        throw new Error("Synthetic lost committed response");
      }
      return reply(url, result.body, result.status);
    };
    return {
      handler: createInstanceInvitationEmailHandler(config, {
        fetch,
        now: Date.now,
      }),
      sends: () => sends,
      messages,
    };
  }
  async function browser(
    h: ReturnType<typeof setup>,
    loseBrowserReply = false,
  ) {
    const instanceId = z
      .string()
      .uuid()
      .parse(
        await query(
          "(SELECT instance_id FROM eb_private.identity_state WHERE singleton)",
        ),
      );
    const scope = {
      projectReference: service.projectReference,
      instanceId,
      actorId: id(1),
    };
    const storage = storageFixture();
    const lifetime = new AbortController();
    const endpoints: string[] = [];
    const accessToken =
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
    const transport = createHostedInstanceInvitationEmail({
      connection: config.connection,
      context: {
        mode: "hosted",
        connectionId: config.connection.id,
        userId: id(1),
        instanceId,
        generation: 1,
      },
      sessionId: id(101),
      lifetime: lifetime.signal,
      credentials: async () => ({ userId: id(1), accessToken }),
      async fetch(url, init) {
        endpoints.push(url);
        expect(new Headers(init.headers).get("Authorization")).toBe(
          "Bearer " + accessToken,
        );
        if (url === origin + "/functions/v1/instance-invitation-email") {
          const response = await h.handler(new Request(url, init));
          if (loseBrowserReply) {
            await response.body?.cancel();
            throw new Error("Synthetic lost browser response");
          }
          Object.defineProperty(response, "url", { value: url });
          return response;
        }
        expect(url).toBe(
          origin + "/rest/v1/rpc/fn_instance_invitation_email_read",
        );
        const input = z
          .strictObject({ request: z.unknown() })
          .parse(JSON.parse(String(init.body))).request;
        expect(JSON.stringify(input)).not.toContain(token);
        const result = z
          .object({ status: z.number(), body: z.unknown() })
          .parse(
            JSON.parse(
              (
                await database.sql(`\\set QUIET on\nBEGIN;${claims()}
          DO $gateway$ BEGIN BEGIN PERFORM set_config('synthetic.reply',jsonb_build_object('status',200,'body',public.fn_instance_invitation_email_read(${json(input)}))::text,true);
          EXCEPTION WHEN OTHERS THEN PERFORM set_config('synthetic.reply',jsonb_build_object('status',CASE WHEN SQLSTATE='42501' THEN 403 ELSE 400 END,'body',jsonb_build_object('code',SQLSTATE,'message',SQLERRM))::text,true);END;END $gateway$;
          SELECT current_setting('synthetic.reply');COMMIT;`)
              )
                .split("\n")
                .at(-1) ?? "",
            ),
          );
        return reply(url, result.body, result.status);
      },
    });
    const reopen = () =>
      createInstanceInvitationEmailSession({
        scope,
        lifetime: lifetime.signal,
        journal: createBrowserInstanceInvitationEmailJournal(
          storage.storage,
          scope,
        ),
        transport,
        invalidated() {},
      });
    return { ...storage, endpoints, reopen, owner: reopen() };
  }
  it.each(["accepted", "rejected", "unknown"] as const)(
    "browser reload reads committed %s without another provider call",
    async (outcome) => {
      const h = setup({ outcome }),
        b = await browser(h);
      expect(await b.owner.send(body)).toMatchObject({ state: outcome });
      b.owner.dispose();
      const restored = b.reopen();
      restored.recover();
      expect(await restored.checkOriginal(body.requestId)).toMatchObject({
        state: outcome,
      });
      expect(b.endpoints).toEqual([
        origin + "/functions/v1/instance-invitation-email",
        origin + "/rest/v1/rpc/fn_instance_invitation_email_read",
      ]);
      expect(h.sends()).toBe(1);
      for (const value of b.values.values()) expect(value).not.toContain(token);
      restored.dispose();
    },
  );
  it.each(["reserve", "finish", "browser"] as const)(
    "browser original recovery after lost %s never sends again",
    async (loss) => {
      const h = setup(loss === "browser" ? {} : { lose: loss }),
        b = await browser(h, loss === "browser");
      await expect(b.owner.send(body)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      b.owner.dispose();
      const restored = b.reopen();
      restored.recover();
      expect(await restored.checkOriginal(body.requestId)).toMatchObject({
        state: loss === "reserve" ? "attempting" : "accepted",
      });
      expect(h.sends()).toBe(loss === "reserve" ? 0 : 1);
      expect(b.endpoints).toEqual([
        origin + "/functions/v1/instance-invitation-email",
        origin + "/rest/v1/rpc/fn_instance_invitation_email_read",
      ]);
      restored.dispose();
    },
  );
  it("browser recovery retires on current administrator loss without replaying delivery", async () => {
    const h = setup(),
      b = await browser(h);
    await b.owner.send(body);
    await database.sql(
      `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
    );
    await expect(b.owner.checkOriginal(body.requestId)).rejects.toMatchObject({
      code: "denied",
    });
    expect(b.owner.getSnapshot()).toMatchObject({
      status: "closed",
      entries: [],
    });
    expect(h.sends()).toBe(1);
    expect(b.values.size).toBe(2);
  });
  it.each(["accepted", "rejected", "unknown"] as const)(
    "commits %s and never resends its original request",
    async (outcome) => {
      const h = setup({ outcome }),
        first = await h.handler(request());
      expect(first.status).toBe(200);
      const original = instanceInvitationEmailReceiptSchema.parse(
        await first.json(),
      );
      expect(original.state).toBe(outcome);
      const replay = await h.handler(request());
      expect(replay.status).toBe(200);
      expect(await replay.json()).toEqual(original);
      expect(h.sends()).toBe(1);
      expect(
        await query(
          "(SELECT count(*) FROM eb_private.instance_invitation_emails)",
        ),
      ).toBe(1);
      expect(
        await query(
          "(SELECT accepted_at IS NULL AND version=1 FROM public.invitations)",
        ),
      ).toBe(true);
      expect(
        await query("(SELECT count(*) FROM public.instance_members)"),
      ).toBe(5);
      const records = JSON.stringify(
        await query(
          "(SELECT to_jsonb(e) FROM eb_private.instance_invitation_emails e)",
        ),
      );
      expect(records).not.toContain(token);
      expect(records).not.toContain("#join=");
      expect(records).not.toContain(config.provider.apiKey);
      expect(JSON.stringify(h.messages[0])).toContain(
        config.appOrigin + "/#join=",
      );
    },
  );
  it("never sends after a lost reservation response and recovers the unfinished original", async () => {
    const h = setup({ lose: "reserve" });
    expect((await h.handler(request())).status).toBe(503);
    const replay = await h.handler(request());
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ state: "attempting" });
    expect(h.sends()).toBe(0);
    await database.sql(
      "UPDATE eb_private.instance_invitation_emails SET attempted_at=attempted_at-interval '1 minute';",
    );
    expect(await (await h.handler(request())).json()).toMatchObject({
      state: "unknown",
    });
    expect(h.sends()).toBe(0);
  });
  it("recovers a lost committed finish response without another external send", async () => {
    const h = setup({ lose: "finish" });
    expect((await h.handler(request())).status).toBe(503);
    const replay = await h.handler(request());
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ state: "accepted" });
    expect(h.sends()).toBe(1);
  });
  it("two concurrent handlers obtain one dispatch permit", async () => {
    const h = setup(),
      responses = await Promise.all([
        h.handler(request()),
        h.handler(request()),
      ]);
    for (const response of responses) expect(response.status).toBe(200);
    expect(h.sends()).toBe(1);
    expect(
      await query(
        "(SELECT count(*) FROM eb_private.instance_invitation_emails)",
      ),
    ).toBe(1);
  });
  it("refuses changed recipient under the same original request", async () => {
    const h = setup();
    expect((await h.handler(request())).status).toBe(200);
    const second = await h.handler(
      request({ ...body, recipient: "other@example.test" }),
    );
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({
      code: "duplicate_request_mismatch",
    });
    expect(h.sends()).toBe(1);
  });
  it.each(["role", "session", "invitation"])(
    "rechecks %s after self read before permitting a send",
    async (boundary) => {
      const h = setup({
        beforeReserve: async () => {
          if (boundary === "role")
            await database.sql(
              `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
            );
          if (boundary === "session")
            await database.sql(
              `DELETE FROM auth.sessions WHERE id='${id(101)}';`,
            );
          if (boundary === "invitation")
            await database.sql(
              `UPDATE public.invitations SET revoked_at=clock_timestamp(),version=version+1 WHERE id='${body.invitationId}';`,
            );
        },
      });
      expect((await h.handler(request())).status).toBeGreaterThanOrEqual(400);
      expect(h.sends()).toBe(0);
      expect(
        await query(
          "(SELECT count(*) FROM eb_private.instance_invitation_emails)",
        ),
      ).toBe(0);
    },
  );
  it("records the original provider fact after role loss and invitation revocation", async () => {
    const h = setup({
      afterSend: async () => {
        await database.sql(
          `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';UPDATE public.invitations SET revoked_at=clock_timestamp(),version=version+1 WHERE id='${body.invitationId}';`,
        );
      },
    });
    const response = await h.handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ state: "accepted" });
    expect(h.sends()).toBe(1);
    expect((await h.handler(request())).status).toBe(403);
    expect(h.sends()).toBe(1);
  });
  it("a budget owner without instance administration cannot send", async () => {
    const h = setup({ actor: 4 });
    expect((await h.handler(request())).status).toBe(403);
    expect(h.sends()).toBe(0);
  });
});
