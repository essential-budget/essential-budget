import { createBrowserInstanceInvitationTokens } from "../../packages/platform/src/browser-instance-invitation-tokens.js";
import { createBrowserInstanceInvitationSession } from "../../packages/platform/src/browser-instance-invitation-session.js";
import { createReadBatches } from "../../packages/platform/src/read-batches.js";
import type { PlatformError } from "../../packages/core/src/errors.js";
import { createInstanceInvitationSession } from "../../packages/platform/src/instance-invitation-session.js";
import { instanceInvitationTokenDigest } from "../../packages/platform/src/instance-invitation-digest.js";
import {
  hostedInvitationLink,
  parseHostedInvitationLink,
} from "../../packages/core/src/hosted-invitation-link.js";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { z } from "zod";
import {
  instanceInvitationReceiptSchema,
  instanceInvitationCommandSchema,
} from "../../packages/core/src/instance-invitation-commands.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { createBrowserInstanceInvitationJournal } from "../../packages/platform/src/instance-invitation-journal.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { memoryStorage } from "../../packages/platform/tests/restore-setup-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { claims, fixture, id, json } from "./mutation-fixture.js";
const issue = instanceInvitationCommandSchema.parse({
  command: "instance-invitation.issue",
  requestId: id(3100),
  tokenDigest: "ab".repeat(32),
});
const revoke = instanceInvitationCommandSchema.parse({
  command: "instance-invitation.revoke",
  requestId: id(3101),
  invitationId: id(900),
  expectedVersion: 1,
});
const capture = z.strictObject({
  data: z.unknown().optional(),
  error: z.strictObject({ code: z.string(), message: z.string() }).optional(),
});
async function setup() {
  const database = await DisposableDatabase.create(),
    scopes: ReturnType<typeof createAdapterScope>[] = [],
    owners: { dispose(): void }[] = [];
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture);
    const storage = memoryStorage(),
      calls: unknown[] = [],
      reads: unknown[] = [];
    let reply: "normal" | "lost" | "wrong-instance" = "normal";
    async function connect() {
      const scope = createAdapterScope();
      scopes.push(scope);
      const connection = scope.select({
        connectionId: id(5000 + scopes.length),
        mode: "hosted",
      });
      const data = createDataAdapter({
        connection,
        scope,
        timeoutMs: 30000,
        transport: {
          async execute(call) {
            call.signal.throwIfAborted();
            expect([
              "bootstrap",
              "bootstrap.refresh",
              "instance-invitation.mutate",
              "instance-invitations.read",
            ]).toContain(call.operation);
            const mutation = call.operation === "instance-invitation.mutate";
            if (mutation) calls.push(call.request);
            if (call.operation === "instance-invitations.read")
              reads.push(call.request);
            call.dispatched();
            const expression = mutation
              ? `public.fn_instance_invitation_mutate(${json(call.request)})`
              : call.operation === "instance-invitations.read"
                ? `public.fn_instance_invitations_read(${json(call.request)})`
                : "public.fn_session_bootstrap()";
            const output = await database.sql(`\\set QUIET on\nBEGIN;${claims()}
     DO $capture$ DECLARE result jsonb;BEGIN
     BEGIN result:=jsonb_build_object('data',${expression});EXCEPTION WHEN OTHERS THEN result:=jsonb_build_object('error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM));END;
     PERFORM set_config('synthetic.result',result::text,true);END $capture$;
     RESET ROLE;SELECT current_setting('synthetic.result');COMMIT;`);
            const result = capture.parse(
              JSON.parse(output.split("\n").at(-1) ?? ""),
            );
            if (result.error)
              throw databaseFailure(result.error, {
                authority: "user",
                operation: mutation ? "mutation" : "read",
              });
            if (mutation && reply !== "normal") {
              const selected = reply;
              reply = "normal";
              if (selected === "lost")
                throw new Error("Synthetic committed reply loss");
              return {
                ...instanceInvitationReceiptSchema.parse(result.data),
                instanceId: id(999),
              };
            }
            return result.data;
          },
        },
      });
      const context = scope.bind(connection, await data.bootstrap(connection));
      const journal = createBrowserInstanceInvitationJournal(
        storage,
        "a".repeat(20),
        context,
      );
      return { data, context, journal, close: () => scope.clear() };
    }
    return {
      database,
      connect,
      async connectBrowserOwner() {
        const session = await connect(),
          lifetime = new AbortController(),
          invalidations: PlatformError[] = [];
        const owner = createBrowserInstanceInvitationSession({
          context: session.context,
          lifetime: lifetime.signal,
          data: session.data,
          storage,
          projectReference: "a".repeat(20),
          readBatches: createReadBatches(),
          invalidated(error) {
            invalidations.push(error);
          },
        });
        owners.push(owner);
        return {
          ...session,
          owner,
          invalidations,
          close() {
            lifetime.abort();
            owner.dispose();
            session.close();
          },
        };
      },
      async connectOwner() {
        const session = await connect();
        const lifetime = new AbortController();
        const tokens = createBrowserInstanceInvitationTokens();
        let generated = 0;
        const owner = createInstanceInvitationSession({
          context: session.context,
          lifetime: lifetime.signal,
          data: session.data,
          journal: session.journal,
          tokens: {
            generate(signal) {
              generated++;
              return tokens.generate(signal);
            },
          },
        });
        owners.push(owner);
        return {
          ...session,
          owner,
          generated: () => generated,
          close() {
            lifetime.abort();
            owner.dispose();
            session.close();
          },
        };
      },
      calls,
      reads,
      storage,
      setReply(value: typeof reply) {
        reply = value;
      },
      async seed() {
        await database.sql(`INSERT INTO public.invitations(id,token_digest,created_by,created_at,expires_at)
    VALUES('${id(900)}','${"cd".repeat(32)}','${id(1)}','2020-01-01','2020-01-08');`);
      },
      async committed(requestId: string) {
        return instanceInvitationReceiptSchema.parse(
          JSON.parse(
            await database.sql(
              `SELECT result FROM public.mutation_receipts WHERE actor_id='${id(1)}' AND request_id='${requestId}';`,
            ),
          ),
        );
      },
      async counts() {
        return JSON.parse(
          await database.sql(
            `SELECT jsonb_build_array((SELECT count(*) FROM public.invitations),(SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.access_audit),(SELECT count(*) FROM public.scope_changes));`,
          ),
        );
      },
      async dispose() {
        for (const owner of owners) owner.dispose();
        for (const scope of scopes) scope.clear();
        await database.dispose();
      },
    };
  } catch (error) {
    for (const owner of owners) owner.dispose();
    for (const scope of scopes) scope.clear();
    await database.dispose();
    throw error;
  }
}
it("owns real token issuance, current discovery and explicit copying without persisting raw capability", async () => {
  const f = await setup();
  try {
    const session = await f.connectOwner();
    await session.owner.refresh();
    const receipt = await session.owner.issue(issue.requestId);
    const link = session.owner.linkMaterial(
      issue.requestId,
      new Date().toISOString(),
    );
    expect(link.invitationId).toBe(receipt.invitationId);
    expect(session.generated()).toBe(1);
    expect(session.journal.read()).toEqual([]);
    expect(session.owner.getSnapshot()).toMatchObject({
      status: "ready",
      pending: [],
      outcomes: [{ receipt, hasToken: true }],
    });
    const stored = await f.database.sql(
      `SELECT jsonb_build_array((SELECT jsonb_agg(to_jsonb(i)) FROM public.invitations i),(SELECT jsonb_agg(to_jsonb(r)) FROM public.mutation_receipts r));`,
    );
    expect(stored).not.toContain(link.token);
    expect(JSON.stringify(session.owner.getSnapshot())).not.toContain(
      link.token,
    );
    expect(
      await f.database.sql(
        `SELECT token_digest FROM public.invitations WHERE id='${receipt.invitationId}';`,
      ),
    ).toBe(instanceInvitationTokenDigest(link.token));
    expect(await f.counts()).toEqual([1, 1, 1, 2]);
  } finally {
    await f.dispose();
  }
});
it("retries a real lost issue response without generating another token or invitation", async () => {
  const f = await setup();
  try {
    const session = await f.connectOwner();
    await session.owner.refresh();
    f.setReply("lost");
    await expect(session.owner.issue(issue.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const command = session.journal.read()[0];
    expect(command?.command).toBe("instance-invitation.issue");
    const receipt = await session.owner.retry(issue.requestId);
    expect(receipt).toEqual(await f.committed(issue.requestId));
    expect(session.generated()).toBe(1);
    expect(f.calls).toEqual([command, command]);
    expect(await f.counts()).toEqual([1, 1, 1, 2]);
    const link = session.owner.linkMaterial(
      issue.requestId,
      new Date().toISOString(),
    );
    expect(
      await f.database.sql(`SELECT token_digest FROM public.invitations;`),
    ).toBe(instanceInvitationTokenDigest(link.token));
  } finally {
    await f.dispose();
  }
});
it("recovers a reloaded issue after co-administrator revocation as historical confirmation without a copyable token", async () => {
  const f = await setup();
  try {
    const first = await f.connectOwner();
    await first.owner.refresh();
    f.setReply("lost");
    await expect(first.owner.issue(issue.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const command = first.journal.read()[0],
      receipt = await f.committed(issue.requestId);
    first.close();
    await f.database.sql(
      `BEGIN;${claims(5)}SELECT public.fn_instance_invitation_mutate(${json({ ...revoke, invitationId: receipt.invitationId })});COMMIT;`,
    );
    const second = await f.connectOwner();
    expect(second.owner.getSnapshot().pending).toMatchObject([
      { requestId: issue.requestId, status: "uncertain" },
    ]);
    expect(await second.owner.retry(issue.requestId)).toEqual(receipt);
    expect(second.generated()).toBe(0);
    expect(second.owner.getSnapshot().invitations?.items[0]).toMatchObject({
      id: receipt.invitationId,
      version: 2,
      revokedAt: expect.any(String),
    });
    expect(() =>
      second.owner.linkMaterial(issue.requestId, new Date().toISOString()),
    ).toThrow(expect.objectContaining({ code: "not_found" }));
    expect(second.journal.read()).toEqual([]);
    expect(f.calls).toEqual([command, command]);
    expect(await f.counts()).toEqual([1, 2, 2, 4]);
  } finally {
    await f.dispose();
  }
});
it("recovers a lost real revocation after reload without changing its original version", async () => {
  const f = await setup();
  try {
    await f.seed();
    const first = await f.connectOwner();
    await first.owner.refresh();
    f.setReply("lost");
    await expect(first.owner.revoke(revoke)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    first.close();
    const second = await f.connectOwner();
    expect(await second.owner.retry(revoke.requestId)).toEqual(
      await f.committed(revoke.requestId),
    );
    expect(f.calls).toEqual([revoke, revoke]);
    expect(second.generated()).toBe(0);
    expect(second.journal.read()).toEqual([]);
    expect(await f.counts()).toEqual([1, 1, 1, 2]);
  } finally {
    await f.dispose();
  }
});
it.each([
  [
    "role",
    `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
    "denied",
  ],
  [
    "membership",
    `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
    "membership_required",
  ],
  [
    "session",
    `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
    "unauthenticated",
  ],
  [
    "soft deletion",
    `UPDATE auth.users SET deleted_at=CURRENT_TIMESTAMP WHERE id='${id(1)}';`,
    "unauthenticated",
  ],
] as const)(
  "retains unknown original recovery and withdraws current rows after actual %s loss",
  async (_label, change, code) => {
    const f = await setup();
    try {
      const session = await f.connectOwner();
      await session.owner.refresh();
      f.setReply("lost");
      await expect(session.owner.issue(issue.requestId)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      const original = session.journal.read()[0];
      await f.database.sql(change);
      await expect(session.owner.retry(issue.requestId)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(session.owner.getSnapshot()).toMatchObject({
        status: "denied",
        invitations: null,
        pending: [
          { requestId: issue.requestId, status: "uncertain", error: { code } },
        ],
      });
      expect(session.journal.read()).toEqual([original]);
      expect(session.generated()).toBe(1);
      expect(await f.counts()).toEqual([1, 1, 1, 2]);
    } finally {
      await f.dispose();
    }
  },
);
it("recovers a lost issuance receipt after reload without refreshing a subsequently revoked link", async () => {
  const f = await setup();
  try {
    const first = await f.connect();
    first.journal.put(issue);
    f.setReply("lost");
    await expect(
      first.data.mutateInstanceInvitation(first.context, issue),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: issue.requestId,
    });
    const committed = await f.committed(issue.requestId);
    first.close();
    await f.database.sql(
      `BEGIN;${claims(5)}SELECT public.fn_instance_invitation_mutate(${json({ ...revoke, invitationId: committed.invitationId })});COMMIT;`,
    );
    const second = await f.connect();
    expect(second.journal.read()).toEqual([issue]);
    expect(f.calls).toEqual([issue]);
    await expect(
      second.data.mutateInstanceInvitation(
        second.context,
        second.journal.read()[0]!,
      ),
    ).resolves.toEqual(committed);
    expect(f.calls).toEqual([issue, issue]);
    expect(await f.counts()).toEqual([1, 2, 2, 4]);
    expect(
      await f.database.sql(
        `SELECT version::text||':'||(revoked_at IS NOT NULL)::text FROM public.invitations;`,
      ),
    ).toBe("2:true");
    second.journal.remove(issue.requestId);
    expect(second.journal.read()).toEqual([]);
  } finally {
    await f.dispose();
  }
});
it("replays lost revocation with its original expected version after reload", async () => {
  const f = await setup();
  try {
    await f.seed();
    const first = await f.connect();
    first.journal.put(revoke);
    f.setReply("lost");
    await expect(
      first.data.mutateInstanceInvitation(first.context, revoke),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    const committed = await f.committed(revoke.requestId);
    first.close();
    const second = await f.connect();
    expect(second.journal.read()).toEqual([revoke]);
    expect(f.calls).toEqual([revoke]);
    await expect(
      second.data.mutateInstanceInvitation(
        second.context,
        second.journal.read()[0]!,
      ),
    ).resolves.toEqual(committed);
    expect(await f.counts()).toEqual([1, 1, 1, 2]);
    second.journal.remove(revoke.requestId);
    expect(second.journal.read()).toEqual([]);
  } finally {
    await f.dispose();
  }
});
it("keeps a cross-instance receipt uncertain and confirms only the original exact retry", async () => {
  const f = await setup();
  try {
    const c = await f.connect();
    c.journal.put(issue);
    f.setReply("wrong-instance");
    await expect(
      c.data.mutateInstanceInvitation(c.context, issue),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    expect(c.journal.read()).toEqual([issue]);
    await expect(
      c.data.mutateInstanceInvitation(c.context, c.journal.read()[0]!),
    ).resolves.toEqual(await f.committed(issue.requestId));
    expect(await f.counts()).toEqual([1, 1, 1, 2]);
  } finally {
    await f.dispose();
  }
});
it("keeps durable intent when a reloaded administrator has lost that role", async () => {
  const f = await setup();
  try {
    const c = await f.connect();
    c.journal.put(issue);
    f.setReply("lost");
    await expect(
      c.data.mutateInstanceInvitation(c.context, issue),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    c.close();
    await f.database.sql(
      `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
    );
    const resumed = await f.connect();
    expect(resumed.journal.read()).toEqual([issue]);
    await expect(
      resumed.data.mutateInstanceInvitation(resumed.context, issue),
    ).rejects.toMatchObject({ code: "denied", requestId: issue.requestId });
    expect(resumed.journal.read()).toEqual([issue]);
    expect(await f.counts()).toEqual([1, 1, 1, 2]);
  } finally {
    await f.dispose();
  }
});
it.each(["membership", "session", "soft-delete"] as const)(
  "rejects historical retry after current %s loss without dropping intent",
  async (kind) => {
    const f = await setup();
    try {
      await f.seed();
      const c = await f.connect();
      c.journal.put(revoke);
      f.setReply("lost");
      await expect(
        c.data.mutateInstanceInvitation(c.context, revoke),
      ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
      await f.database.sql(
        kind === "membership"
          ? `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`
          : kind === "session"
            ? `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`
            : `UPDATE auth.users SET deleted_at=clock_timestamp() WHERE id='${id(1)}';`,
      );
      await expect(
        c.data.mutateInstanceInvitation(c.context, revoke),
      ).rejects.toMatchObject({
        code: kind === "membership" ? "membership_required" : "unauthenticated",
        requestId: revoke.requestId,
      });
      expect(c.journal.read()).toEqual([revoke]);
      expect(await f.counts()).toEqual([1, 1, 1, 2]);
    } finally {
      await f.dispose();
    }
  },
);
it("retains the original digest when another body reuses an already committed request", async () => {
  const f = await setup();
  try {
    const c = await f.connect();
    c.journal.put(issue);
    await c.data.mutateInstanceInvitation(c.context, issue);
    const changed = instanceInvitationCommandSchema.parse({
      ...issue,
      tokenDigest: "ef".repeat(32),
    });
    expect(() => c.journal.put(changed)).toThrow();
    await expect(
      c.data.mutateInstanceInvitation(c.context, changed),
    ).rejects.toMatchObject({
      code: "duplicate_request_mismatch",
      requestId: issue.requestId,
    });
    expect(c.journal.read()).toEqual([issue]);
    expect(await f.counts()).toEqual([1, 1, 1, 2]);
  } finally {
    await f.dispose();
  }
});

it("issues a generated capability while persisting only its digest and public link metadata", async () => {
  const f = await setup();
  try {
    const c = await f.connect(),
      material = createBrowserInstanceInvitationTokens().generate(
        new AbortController().signal,
      );
    const command = instanceInvitationCommandSchema.parse({
      ...issue,
      tokenDigest: material.tokenDigest,
    });
    c.journal.put(command);
    const receipt = await c.data.mutateInstanceInvitation(c.context, command);
    const connection = {
      id: id(7000),
      name: "Synthetic group",
      projectReference: "a".repeat(20),
      publishableKey: "sb_publishable_" + "p".repeat(32),
    };
    const link = hostedInvitationLink(
      {
        version: 1,
        connection,
        invitationId: receipt.invitationId,
        token: material.token,
      },
      "https://budget.example.invalid",
    );
    const parsed = parseHostedInvitationLink(link);
    expect(instanceInvitationTokenDigest(parsed.token)).toBe(
      material.tokenDigest,
    );
    expect(parsed.invitationId).toBe(receipt.invitationId);
    expect(c.journal.read()).toEqual([command]);
    expect(f.storage.getItem(f.storage.key(0)!)!).not.toContain(material.token);
    expect(
      await f.database.sql("SELECT token_digest FROM public.invitations;"),
    ).toBe(material.tokenDigest);
    const persisted = await f.database.sql(
      "SELECT jsonb_build_array((SELECT jsonb_agg(to_jsonb(i)) FROM public.invitations i),(SELECT jsonb_agg(to_jsonb(r)) FROM public.mutation_receipts r))::text;",
    );
    expect(persisted).not.toContain(material.token);
    expect(await f.counts()).toEqual([1, 1, 1, 2]);
  } finally {
    await f.dispose();
  }
});

it("composes lazy browser administration with real issuance, copy and current revision refresh", async () => {
  const f = await setup();
  try {
    const session = await f.connectBrowserOwner();
    expect(session.owner.getSnapshot().status).toBe("idle");
    await session.owner.refreshObserved();
    expect(f.reads).toEqual([]);
    expect(f.calls).toEqual([]);
    await session.owner.refresh();
    const receipt = await session.owner.issue(issue.requestId);
    const link = session.owner.linkMaterial(
      issue.requestId,
      new Date().toISOString(),
    );
    expect(link.invitationId).toBe(receipt.invitationId);
    expect(
      await f.database.sql("SELECT token_digest FROM public.invitations;"),
    ).toBe(instanceInvitationTokenDigest(link.token));
    expect(session.journal.read()).toEqual([]);
    expect(session.invalidations).toEqual([]);
    await session.owner.refreshObserved(receipt.scopeRevision);
    expect(session.owner.getSnapshot().invitations?.scopeRevision).toBe(
      receipt.scopeRevision,
    );
    const count = f.reads.length;
    session.owner.close();
    await session.owner.refreshObserved();
    expect(f.reads).toHaveLength(count);
    expect(() =>
      session.owner.linkMaterial(issue.requestId, new Date().toISOString()),
    ).toThrow();
    expect(await f.counts()).toEqual([1, 1, 1, 2]);
  } finally {
    await f.dispose();
  }
});
it("retires browser administration on actual role loss while ordinary membership remains valid", async () => {
  const f = await setup();
  try {
    const session = await f.connectBrowserOwner();
    await session.owner.refresh();
    await session.owner.issue(issue.requestId);
    await f.database.sql(
      `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
    );
    await expect(session.owner.refreshObserved()).rejects.toMatchObject({
      code: "denied",
    });
    expect(session.owner.getSnapshot()).toMatchObject({
      status: "closed",
      invitations: null,
      outcomes: [],
    });
    expect(session.invalidations).toMatchObject([{ code: "denied" }]);
    expect(await session.data.refreshBootstrap(session.context)).toMatchObject({
      state: "ready",
      instanceRole: "member",
      budgets: [{ id: id(20) }],
    });
    expect(await f.counts()).toEqual([1, 1, 1, 2]);
  } finally {
    await f.dispose();
  }
});
it("refreshes observed browser lifecycle after a real co-administrator revocation", async () => {
  const f = await setup();
  try {
    const session = await f.connectBrowserOwner();
    await session.owner.refresh();
    const receipt = await session.owner.issue(issue.requestId);
    await f.database.sql(
      `BEGIN;${claims(5)}SELECT public.fn_instance_invitation_mutate(${json({ ...revoke, invitationId: receipt.invitationId })});COMMIT;`,
    );
    await session.owner.refreshObserved(receipt.scopeRevision + 1);
    expect(session.owner.getSnapshot().invitations?.items[0]).toMatchObject({
      id: receipt.invitationId,
      version: 2,
      revokedAt: expect.any(String),
    });
    expect(() =>
      session.owner.linkMaterial(issue.requestId, new Date().toISOString()),
    ).toThrow(expect.objectContaining({ code: "denied" }));
    expect(session.owner.getSnapshot().outcomes[0]?.receipt).toEqual(receipt);
    expect(session.invalidations).toEqual([]);
    expect(await f.counts()).toEqual([1, 2, 2, 4]);
  } finally {
    await f.dispose();
  }
});
it("recovers the exact browser original after a lost real receipt and replacement without raw material", async () => {
  const f = await setup();
  try {
    const first = await f.connectBrowserOwner();
    await first.owner.refresh();
    f.setReply("lost");
    await expect(first.owner.issue(issue.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const command = first.journal.read()[0],
      receipt = await f.committed(issue.requestId);
    first.close();
    const current = await f.connectBrowserOwner(),
      count = f.calls.length;
    await current.owner.refreshObserved();
    expect(f.calls).toHaveLength(count);
    expect(await current.owner.retry(issue.requestId)).toEqual(receipt);
    expect(f.calls).toEqual([command, command]);
    expect(current.owner.getSnapshot().outcomes).toMatchObject([
      { hasToken: false },
    ]);
    expect(() =>
      current.owner.linkMaterial(issue.requestId, new Date().toISOString()),
    ).toThrow(expect.objectContaining({ code: "not_found" }));
    expect(current.journal.read()).toEqual([]);
    expect(await f.counts()).toEqual([1, 1, 1, 2]);
    await f.database.sql(
      `BEGIN;${claims(5)}SELECT public.fn_instance_invitation_mutate(${json({ ...revoke, invitationId: receipt.invitationId })});COMMIT;`,
    );
    await current.owner.refreshObserved(receipt.scopeRevision + 1);
    expect(current.owner.getSnapshot().invitations?.items[0]).toMatchObject({
      id: receipt.invitationId,
      version: 2,
      revokedAt: expect.any(String),
    });
    expect(await f.counts()).toEqual([1, 2, 2, 4]);
  } finally {
    await f.dispose();
  }
});
it("preserves a browser unknown original when current role denial retires recovery observers", async () => {
  const f = await setup();
  try {
    const session = await f.connectBrowserOwner();
    await session.owner.refresh();
    f.setReply("lost");
    await expect(session.owner.issue(issue.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    const original = session.journal.read();
    await f.database.sql(
      `UPDATE public.instance_members SET role='member' WHERE user_id='${id(1)}';`,
    );
    await expect(session.owner.retry(issue.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(session.owner.getSnapshot().status).toBe("closed");
    expect(session.invalidations).toMatchObject([{ code: "denied" }]);
    expect(session.journal.read()).toEqual(original);
    expect(await f.counts()).toEqual([1, 1, 1, 2]);
  } finally {
    await f.dispose();
  }
});
