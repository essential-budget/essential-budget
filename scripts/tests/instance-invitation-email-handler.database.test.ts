import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createInstanceInvitationEmailHandler } from "../../packages/platform/src/server/instance-invitation-email-handler.js";
import { createInstanceEmailConfigurationHandler } from "../../packages/platform/src/server/instance-email-configuration-handler.js";
import { instanceEmailConfigurationIntent } from "../../packages/core/src/instance-email-configuration.js";
import { instanceInvitationTokenDigest } from "../../packages/platform/src/instance-invitation-digest.js";
import { instanceInvitationEmailReceiptSchema } from "../../packages/core/src/instance-invitation-email.js";
import { createInstanceEmailConfigurationSession } from "../../packages/platform/src/instance-email-configuration-session.js";
import { createHostedInstanceEmailConfiguration } from "../../packages/platform/src/hosted-instance-email-configuration.js";
import { createBrowserInstanceEmailConfigurationJournal } from "../../packages/platform/src/instance-email-configuration-journal.js";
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
const safeLogging = `SET LOCAL log_statement='none'; SET LOCAL log_min_duration_statement=-1;
  SET LOCAL log_min_duration_sample=-1; SET LOCAL log_transaction_sample_rate=0;
  SET LOCAL log_parameter_max_length_on_error=0; SET LOCAL pgaudit.log='none';
  SET LOCAL pgaudit.log_parameter='off'; SET LOCAL auto_explain.log_min_duration=-1;`;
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
function configurationRequest(input: unknown) {
  return new Request(origin + "/functions/v1/instance-email-configuration", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer synthetic.user.signature",
    },
    body: JSON.stringify(input),
  });
}
const configure = {
  command: "instance-email.configure",
  requestId: id(2800),
  expectedVersion: 0,
  configuration: {
    connectionId: config.connection.id,
    groupName: "Saved group",
    appOrigin: "https://saved.example.invalid",
    provider: config.provider,
  },
};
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
      lose?: "reserve" | "finish" | "configuration";
      outcome?: "accepted" | "rejected" | "unknown";
      actor?: number;
      beforeReserve?: () => Promise<void>;
      afterSend?: () => Promise<void>;
      beforeUse?: () => Promise<void>;
      deployment?: false;
      providerKey?: string;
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
          "Bearer " + (options.providerKey ?? config.provider.apiKey),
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
        [
          origin + "/rest/v1/rpc/fn_secret_service_ready",
          "fn_secret_service_ready",
        ],
        [
          origin + "/rest/v1/rpc/fn_instance_email_configuration_use",
          "fn_instance_email_configuration_use",
        ],
        [
          origin + "/rest/v1/rpc/fn_instance_email_configuration_status",
          "fn_instance_email_configuration_status",
        ],
        [
          origin + "/rest/v1/rpc/fn_instance_email_configuration_read",
          "fn_instance_email_configuration_read",
        ],
        [
          origin + "/rest/v1/rpc/fn_instance_email_configuration_set",
          "fn_instance_email_configuration_set",
        ],
      ]).get(url);
      if (!name) throw new Error("Unexpected synthetic destination");
      if (name.endsWith("_reserve")) await options.beforeReserve?.();
      if (name === "fn_instance_email_configuration_use")
        await options.beforeUse?.();
      const userRpc = [
        "fn_instance_admission_identity",
        "fn_instance_email_configuration_status",
        "fn_instance_email_configuration_read",
      ].includes(name);
      expect(new Headers(init.headers).get("apikey")).toBe(
        userRpc ? service.publishableKey : service.secretKey,
      );
      const input =
        name === "fn_secret_service_ready"
          ? undefined
          : z
              .strictObject({ request: z.unknown() })
              .parse(JSON.parse(String(init.body))).request;
      const result = z.object({ status: z.number(), body: z.unknown() }).parse(
        JSON.parse(
          (
            await database.sql(`\\set QUIET on\nBEGIN;${safeLogging}${userRpc ? claims(options.actor ?? 1) : "SET LOCAL ROLE service_role;"}
      DO $gateway$ BEGIN BEGIN PERFORM set_config('synthetic.reply',jsonb_build_object('status',200,'body',public.${name}(${input === undefined ? "" : json(input)}))::text,true);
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
          (name.endsWith("_finish") && options.lose === "finish") ||
          (name === "fn_instance_email_configuration_set" &&
            options.lose === "configuration"))
      ) {
        lost = true;
        throw new Error("Synthetic lost committed response");
      }
      return reply(url, result.body, result.status);
    };
    return {
      handler: createInstanceInvitationEmailHandler(
        options.deployment === false ? { service } : config,
        {
          fetch,
          now: Date.now,
        },
      ),
      configurationHandler: createInstanceEmailConfigurationHandler(
        options.deployment === false ? { service } : config,
        { fetch, now: Date.now },
      ),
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
  it("configures a service-only instance and uses its saved sender and message context", async () => {
    const h = setup({ deployment: false, providerKey: "re_saved" });
    const initial = await h.configurationHandler(
      configurationRequest({ command: "instance-email.status" }),
    );
    expect(await initial.json()).toMatchObject({
      version: 0,
      source: "none",
      configuration: null,
    });
    const command = {
      ...configure,
      configuration: {
        ...configure.configuration,
        provider: {
          ...config.provider,
          sender: "saved@example.test",
          apiKey: "re_saved",
        },
      },
    };
    const configured = await h.configurationHandler(
      configurationRequest(command),
    );
    expect(configured.status).toBe(200);
    const saved = await configured.json();
    expect(saved).toMatchObject({
      version: 1,
      configuration: {
        groupName: "Saved group",
        provider: { sender: "saved@example.test" },
      },
    });
    expect(JSON.stringify(saved)).not.toContain("re_saved");
    const sent = await h.handler(request());
    expect(sent.status).toBe(200);
    expect(await sent.json()).toMatchObject({ state: "accepted" });
    expect(h.sends()).toBe(1);
    expect(h.messages[0]).toMatchObject({ from: "saved@example.test" });
    expect(JSON.stringify(h.messages[0])).toContain(
      "https://saved.example.invalid/#join=",
    );
    expect(
      await query(
        "(SELECT count(*) FROM eb_private.instance_email_configuration_receipts)",
      ),
    ).toBe(1);
  });
  it("keeps explicit disable authoritative over deployment fallback and permits fresh reconfiguration", async () => {
    const h = setup(),
      disable = {
        command: "instance-email.disable",
        requestId: id(2801),
        expectedVersion: 0,
      };
    expect(
      (await h.configurationHandler(configurationRequest(disable))).status,
    ).toBe(200);
    const disabled = await h.configurationHandler(
      configurationRequest({ command: "instance-email.status" }),
    );
    expect(await disabled.json()).toMatchObject({
      version: 1,
      source: "instance",
      configuration: null,
    });
    const refused = await h.handler(request());
    expect(await refused.json()).toMatchObject({ state: "rejected" });
    expect(h.sends()).toBe(0);
    expect(await (await h.handler(request())).json()).toMatchObject({
      state: "rejected",
    });
    expect(h.sends()).toBe(0);
    expect(
      (
        await h.configurationHandler(
          configurationRequest({ ...configure, expectedVersion: 1 }),
        )
      ).status,
    ).toBe(200);
    const original = await h.configurationHandler(
      configurationRequest({ command: "instance-email.read", intent: disable }),
    );
    expect(await original.json()).toMatchObject({
      version: 1,
      configuration: null,
    });
    expect(
      await (
        await h.configurationHandler(
          configurationRequest({ command: "instance-email.status" }),
        )
      ).json(),
    ).toMatchObject({
      version: 2,
      source: "instance",
      configuration: { groupName: "Saved group" },
    });
    expect(
      await (await h.handler(request({ ...body, requestId: id(2802) }))).json(),
    ).toMatchObject({ state: "accepted" });
    expect(h.sends()).toBe(1);
  });
  it("recovers a committed configuration with a lost response without another secret write", async () => {
    const h = setup({ lose: "configuration", deployment: false });
    const first = await h.configurationHandler(configurationRequest(configure));
    expect(first.status).toBe(503);
    expect(await first.json()).toMatchObject({
      code: "transport_outcome_unknown",
    });
    const original = await h.configurationHandler(
      configurationRequest({
        command: "instance-email.read",
        intent: instanceEmailConfigurationIntent(configure),
      }),
    );
    expect(original.status).toBe(200);
    expect(await original.json()).toMatchObject({
      version: 1,
      requestId: configure.requestId,
    });
    expect(
      await query(
        "(SELECT count(*) FROM eb_private.instance_email_configuration_receipts)",
      ),
    ).toBe(1);
    expect(await query("(SELECT count(*) FROM vault.secrets)")).toBe(1);
    expect(await (await h.handler(request())).json()).toMatchObject({
      state: "accepted",
    });
    expect(h.sends()).toBe(1);
  });
  it("rejects another administrator's stale reviewed version through the real configuration handler", async () => {
    const first = setup(),
      second = setup({ actor: 5 });
    expect(
      (await first.configurationHandler(configurationRequest(configure)))
        .status,
    ).toBe(200);
    const stale = await second.configurationHandler(
      configurationRequest({ ...configure, requestId: id(2803) }),
    );
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "version_conflict" });
    expect(
      await query("(SELECT version FROM eb_private.instance_email_settings)"),
    ).toBe(1);
    expect(
      await query(
        "(SELECT count(*) FROM eb_private.instance_email_configuration_receipts)",
      ),
    ).toBe(1);
  });
  it("sends nothing when administrator authority disappears between reservation and protected use", async () => {
    const h = setup({
      beforeUse: async () => {
        await database.sql(
          `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
        );
      },
    });
    const response = await h.handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ state: "rejected" });
    expect(h.sends()).toBe(0);
    expect(
      await query("(SELECT state FROM eb_private.instance_invitation_emails)"),
    ).toBe("rejected");
  });
  async function configurationBrowser(
    h: ReturnType<typeof setup>,
    loseBrowserReply = false,
  ) {
    const instanceId = z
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
      },
      storage = storageFixture(),
      lifetime = new AbortController();
    const operations: unknown[] = [];
    let dispatched = 0,
      lost = false;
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
    const transport = createHostedInstanceEmailConfiguration({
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
        expect(url).toBe(origin + "/functions/v1/instance-email-configuration");
        expect(new Headers(init.headers).get("authorization")).toBe(
          "Bearer " + accessToken,
        );
        const operation = JSON.parse(String(init.body));
        operations.push(operation);
        const response = await h.configurationHandler(new Request(url, init));
        if (
          loseBrowserReply &&
          !lost &&
          operation.command === "instance-email.configure"
        ) {
          lost = true;
          await response.body?.cancel();
          throw new Error("Synthetic lost configuration browser response");
        }
        Object.defineProperty(response, "url", { value: url });
        return response;
      },
    });
    const reopen = () =>
      createBrowserInstanceEmailConfigurationJournal(storage.storage, scope);
    return {
      ...storage,
      operations,
      transport,
      reopen,
      journal: reopen(),
      reopenOwner: () =>
        createInstanceEmailConfigurationSession({
          scope,
          lifetime: lifetime.signal,
          journal: reopen(),
          transport,
          invalidated() {},
        }),
      scope,
      lifetime,
      options: {
        signal: lifetime.signal,
        dispatched() {
          dispatched++;
        },
      },
      dispatches: () => dispatched,
    };
  }
  it.each(["none", "configuration", "browser"] as const)(
    "configuration transport recovers a saved original through SQL after %s response loss",
    async (loss) => {
      const h = setup({
          deployment: false,
          ...(loss === "configuration"
            ? { lose: "configuration" as const }
            : {}),
        }),
        b = await configurationBrowser(h, loss === "browser"),
        intent = instanceEmailConfigurationIntent(configure);
      try {
        expect(await b.transport.status(b.options)).toMatchObject({
          version: 0,
          source: "none",
          configuration: null,
        });
        b.journal.put(intent);
        if (loss === "none")
          b.journal.observe(
            intent,
            await b.transport.write(configure, b.options),
          );
        else
          await expect(
            b.transport.write(configure, b.options),
          ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
        const restored = b.reopen(),
          record = restored.read()[0]!;
        expect(record.intent).toEqual(intent);
        const receipt = await b.transport.read(record.intent, b.options);
        expect(receipt).toMatchObject({
          version: 1,
          requestId: configure.requestId,
        });
        restored.observe(record.intent, receipt);
        expect(b.dispatches()).toBe(1);
        expect(await query("(SELECT count(*) FROM vault.secrets)")).toBe(1);
        expect(
          await query(
            "(SELECT count(*) FROM eb_private.instance_email_configuration_receipts)",
          ),
        ).toBe(1);
        const disable = {
          command: "instance-email.disable",
          requestId: id(2811),
          expectedVersion: 1,
        };
        b.journal.put(instanceEmailConfigurationIntent(disable));
        b.journal.observe(
          instanceEmailConfigurationIntent(disable),
          await b.transport.write(disable, b.options),
        );
        expect(await b.transport.read(intent, b.options)).toMatchObject({
          version: 1,
          configuration: { groupName: "Saved group" },
        });
        expect(await b.transport.status(b.options)).toMatchObject({
          version: 2,
          source: "instance",
          configuration: null,
        });
        expect(b.dispatches()).toBe(2);
        expect(h.sends()).toBe(0);
        expect(await query("(SELECT count(*) FROM vault.secrets)")).toBe(0);
        for (const raw of b.values.values())
          expect(raw).not.toMatch(
            /apiKey|username|password|re_synthetic|credentialDigest/,
          );
      } finally {
        b.lifetime.abort();
      }
    },
  );
  it("configuration transport refuses current role loss for status, original reads and writes", async () => {
    const h = setup({ deployment: false }),
      b = await configurationBrowser(h),
      intent = instanceEmailConfigurationIntent(configure);
    try {
      b.journal.put(intent);
      b.journal.observe(intent, await b.transport.write(configure, b.options));
      await database.sql(
        `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
      );
      await expect(b.transport.status(b.options)).rejects.toMatchObject({
        code: "denied",
      });
      await expect(b.transport.read(intent, b.options)).rejects.toMatchObject({
        code: "denied",
      });
      await expect(
        b.transport.write(
          {
            command: "instance-email.disable",
            requestId: id(2811),
            expectedVersion: 1,
          },
          b.options,
        ),
      ).rejects.toMatchObject({ code: "denied" });
      expect(
        await query(
          "(SELECT count(*) FROM eb_private.instance_email_configuration_receipts)",
        ),
      ).toBe(1);
      expect(h.sends()).toBe(0);
    } finally {
      b.lifetime.abort();
    }
  });
  it("configuration state reopens a lost committed original and requires a fresh credential decision", async () => {
    const h = setup({ deployment: false, lose: "configuration" }),
      b = await configurationBrowser(h),
      first = b.reopenOwner();
    let restored: ReturnType<typeof b.reopenOwner> | undefined;
    try {
      await first.refresh();
      await expect(first.write(configure)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      first.dispose();
      restored = b.reopenOwner();
      restored.recover();
      expect(await restored.checkOriginal(configure.requestId)).toMatchObject({
        version: 1,
      });
      expect(restored.getSnapshot().configuration).toBeNull();
      await restored.refresh();
      expect(restored.getSnapshot().configuration?.version).toBe(1);
      const replacement = {
        ...configure,
        expectedVersion: 1,
        configuration: {
          ...configure.configuration,
          provider: {
            ...configure.configuration.provider,
            apiKey: "re_replacement",
          },
        },
      };
      await expect(restored.write(replacement)).rejects.toMatchObject({
        code: "duplicate_request_mismatch",
      });
      expect(
        await restored.write({ ...replacement, requestId: id(2813) }),
      ).toMatchObject({ version: 2 });
      expect(restored.getSnapshot().configuration).toBeNull();
      await restored.refresh();
      expect(restored.getSnapshot().configuration?.version).toBe(2);
      expect(
        await query(
          "(SELECT count(*) FROM eb_private.instance_email_configuration_receipts)",
        ),
      ).toBe(2);
      expect(await query("(SELECT count(*) FROM vault.secrets)")).toBe(1);
      expect(h.sends()).toBe(0);
      for (const raw of b.values.values())
        expect(raw).not.toMatch(
          /apiKey|re_synthetic|re_replacement|credentialDigest/,
        );
      expect(JSON.stringify(restored.getSnapshot())).not.toMatch(
        /apiKey|re_synthetic|re_replacement|credentialDigest/,
      );
    } finally {
      first.dispose();
      restored?.dispose();
      b.lifetime.abort();
    }
  });
  it("configuration state cannot resend an absent original but permits a fresh reviewed request", async () => {
    const h = setup({ deployment: false }),
      b = await configurationBrowser(h),
      owner = b.reopenOwner();
    try {
      b.journal.put(instanceEmailConfigurationIntent(configure));
      owner.recover();
      expect(await owner.checkOriginal(configure.requestId)).toBeNull();
      await owner.refresh();
      await expect(owner.write(configure)).rejects.toMatchObject({
        code: "duplicate_request_mismatch",
      });
      expect(
        await query(
          "(SELECT count(*) FROM eb_private.instance_email_configuration_receipts)",
        ),
      ).toBe(0);
      expect(
        await owner.write({ ...configure, requestId: id(2814) }),
      ).toMatchObject({ version: 1 });
      expect(
        await query(
          "(SELECT count(*) FROM eb_private.instance_email_configuration_receipts)",
        ),
      ).toBe(1);
      expect(h.sends()).toBe(0);
    } finally {
      owner.dispose();
      b.lifetime.abort();
    }
  });
});
