import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { z } from "zod";
import {
  notificationReadCommandSchema,
  notificationReadReceiptSchema,
} from "../../packages/core/src/notification-read.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createNotificationReadSession } from "../../packages/platform/src/notification-read-session.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { createBrowserNotificationReadJournal } from "../../packages/platform/src/notification-read-journal.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { memoryStorage } from "../../packages/platform/tests/restore-setup-fixture.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, claims, id, json } from "./mutation-fixture.js";

const command = notificationReadCommandSchema.parse({
  command: "notification.mark-read",
  requestId: id(2900),
  targets: [
    { notificationId: id(501), expectedVersion: 1 },
    { notificationId: id(502), expectedVersion: 5 },
  ],
});
const captured = z.strictObject({
  data: z.unknown().optional(),
  error: z.strictObject({ code: z.string(), message: z.string() }).optional(),
});
async function setup() {
  const database = await DisposableDatabase.create();
  const scopes: ReturnType<typeof createAdapterScope>[] = [];
  const lifetimes: AbortController[] = [];
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(
      fixture +
        `INSERT INTO public.notifications(id,recipient_id,kind,parameters,version,read_at) VALUES
      ('${id(501)}','${id(1)}','system','{"version":1,"title":"Synthetic original"}',1,NULL),
      ('${id(502)}','${id(1)}','system','{"version":1}',5,'2026-11-14T00:00:00.000Z'),
      ('${id(599)}','${id(6)}','system','{"version":1}',1,NULL);`,
    );
    const storage = memoryStorage();
    const calls: unknown[] = [];
    let reply: "normal" | "lost" | "reordered" = "normal";
    async function connect() {
      const lifetime = new AbortController();
      lifetimes.push(lifetime);
      const scope = createAdapterScope();
      scopes.push(scope);
      const connection = scope.select({
        connectionId: id(900 + scopes.length),
        mode: "hosted",
      });
      const data = createDataAdapter({
        connection,
        scope,
        timeoutMs: 30000,
        transport: {
          async execute(input) {
            input.signal.throwIfAborted();
            expect([
              "bootstrap",
              "notification-read.mutate",
              "notifications.read",
            ]).toContain(input.operation);
            input.dispatched();
            const mutation = input.operation === "notification-read.mutate";
            if (mutation) calls.push(input.request);
            const expression = mutation
              ? `public.fn_notifications_mark_read(${json(input.request)})`
              : input.operation === "notifications.read"
                ? `public.fn_notifications_read(${json(input.request)})`
                : "public.fn_session_bootstrap()";
            const output =
              await database.sql(`\\set QUIET on\nBEGIN;${claims(1)}
            DO $capture$ DECLARE result jsonb; BEGIN
            BEGIN result:=jsonb_build_object('data',${expression});
            EXCEPTION WHEN OTHERS THEN result:=jsonb_build_object('error',jsonb_build_object('code',SQLSTATE,'message',SQLERRM));END;
            PERFORM set_config('synthetic.result',result::text,true);END $capture$;
            RESET ROLE;SELECT current_setting('synthetic.result');COMMIT;`);
            const result = captured.parse(
              JSON.parse(output.split("\n").at(-1) ?? ""),
            );
            if (result.error)
              throw databaseFailure(result.error, {
                authority: "user",
                operation: mutation ? "mutation" : "read",
              });
            if (mutation && reply === "lost") {
              reply = "normal";
              throw new Error("Synthetic committed reply loss");
            }
            if (mutation && reply === "reordered") {
              reply = "normal";
              const value = notificationReadReceiptSchema.parse(result.data);
              return { ...value, results: [...value.results].reverse() };
            }
            return result.data;
          },
        },
      });
      const context = scope.bind(connection, await data.bootstrap(connection));
      const journal = createBrowserNotificationReadJournal(
        storage,
        "a".repeat(20),
        context,
      );
      return {
        data,
        context,
        journal,
        owner: () =>
          createNotificationReadSession({
            context,
            data,
            journal,
            lifetime: lifetime.signal,
          }),
        close() {
          lifetime.abort();
          scope.clear();
        },
      };
    }
    return {
      database,
      connect,
      calls,
      setReply(value: typeof reply) {
        reply = value;
      },
      async state() {
        return JSON.parse(
          await database.sql(`SELECT jsonb_build_array(
          (SELECT jsonb_agg(jsonb_build_array(id,version,read_at,parameters) ORDER BY id) FROM public.notifications),
          (SELECT count(*) FROM public.mutation_receipts),
          (SELECT revision FROM public.scope_revisions WHERE kind='personal' AND id='${id(1)}'),
          (SELECT count(*) FROM public.scope_changes WHERE scope_kind='personal' AND scope_id='${id(1)}'));`),
        );
      },
      async dispose() {
        for (const lifetime of lifetimes) lifetime.abort();
        for (const scope of scopes) scope.clear();
        await database.dispose();
      },
    };
  } catch (error) {
    for (const lifetime of lifetimes) lifetime.abort();
    for (const scope of scopes) scope.clear();
    await database.dispose();
    throw error;
  }
}

it("recovers only original targets after a lost commit, replacement lifetime and later content", async () => {
  const f = await setup();
  try {
    const first = await f.connect();
    first.journal.put(command);
    f.setReply("lost");
    await expect(
      first.data.markNotificationsRead(first.context, command),
    ).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: command.requestId,
    });
    const committed = notificationReadReceiptSchema.parse(
      JSON.parse(
        await f.database.sql(
          `SELECT result FROM public.mutation_receipts WHERE request_id='${command.requestId}';`,
        ),
      ),
    );
    first.close();
    await f.database
      .sql(`UPDATE public.notifications SET version=version+1,parameters='{"version":1,"title":"Synthetic later content"}' WHERE id='${id(501)}';
      INSERT INTO public.notifications(id,recipient_id,kind,parameters) VALUES('${id(503)}','${id(1)}','system','{"version":1}');
      SELECT eb_private.fn_invitation_preferences_changed('${id(1)}','${id(2999)}');`);
    const before = await f.state(),
      current = await f.connect();
    expect(current.journal.read()).toEqual([command]);
    const recovered = await current.data.markNotificationsRead(
      current.context,
      current.journal.read()[0]!,
    );
    expect(recovered).toEqual(committed);
    expect(recovered.results[0]!.version).toBe(2);
    expect(await f.state()).toEqual(before);
    expect(
      JSON.parse(
        await f.database.sql(
          `SELECT jsonb_build_array(version,read_at) FROM public.notifications WHERE id='${id(503)}';`,
        ),
      ),
    ).toEqual([1, null]);
    expect(f.calls).toEqual([command, command]);
    current.journal.remove(recovered.requestId);
    expect(current.journal.read()).toEqual([]);
  } finally {
    await f.dispose();
  }
});
it.each(["session", "membership", "account"] as const)(
  "preserves uncertain intent when current %s authority no longer permits replay",
  async (kind) => {
    const f = await setup();
    try {
      const current = await f.connect();
      current.journal.put(command);
      f.setReply("lost");
      await expect(
        current.data.markNotificationsRead(current.context, command),
      ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
      await f.database.sql(
        kind === "session"
          ? `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`
          : kind === "membership"
            ? `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`
            : `DELETE FROM auth.users WHERE id='${id(1)}';`,
      );
      const before = await f.state();
      await expect(
        current.data.markNotificationsRead(
          current.context,
          current.journal.read()[0]!,
        ),
      ).rejects.toMatchObject({
        code: kind === "membership" ? "membership_required" : "unauthenticated",
        requestId: command.requestId,
      });
      expect(current.journal.read()).toEqual([command]);
      expect(await f.state()).toEqual(before);
      expect(
        await f.database.sql(
          `SELECT count(*) FROM public.mutation_receipts WHERE request_id='${command.requestId}';`,
        ),
      ).toBe("1");
    } finally {
      await f.dispose();
    }
  },
);
it.each(["foreign", "stale"] as const)(
  "preserves confirmed %s refusal and unchanged SQL through the adapter",
  async (kind) => {
    const f = await setup();
    try {
      const current = await f.connect(),
        before = await f.state();
      const input = {
        ...command,
        targets:
          kind === "foreign"
            ? [
                command.targets[0]!,
                { notificationId: id(599), expectedVersion: 1 },
              ]
            : [
                { ...command.targets[0]!, expectedVersion: 2 },
                command.targets[1]!,
              ],
      };
      await expect(
        current.data.markNotificationsRead(current.context, input),
      ).rejects.toMatchObject({
        code: kind === "foreign" ? "denied" : "version_conflict",
        requestId: command.requestId,
      });
      expect(await f.state()).toEqual(before);
    } finally {
      await f.dispose();
    }
  },
);
it("keeps a reordered committed wire reply uncertain until the original receipt is recovered", async () => {
  const f = await setup();
  try {
    const current = await f.connect();
    current.journal.put(command);
    f.setReply("reordered");
    await expect(
      current.data.markNotificationsRead(current.context, command),
    ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    const before = await f.state();
    expect(current.journal.read()).toEqual([command]);
    const result = await current.data.markNotificationsRead(
      current.context,
      current.journal.read()[0]!,
    );
    expect(result.results.map((row) => row.notificationId)).toEqual(
      command.targets.map((row) => row.notificationId),
    );
    expect(await f.state()).toEqual(before);
  } finally {
    await f.dispose();
  }
});

it("reconciles scoped optimistic acknowledgement from current committed SQL history", async () => {
  const f = await setup();
  try {
    const current = await f.connect(),
      owner = current.owner();
    await owner.refresh();
    expect(owner.getSnapshot()).toMatchObject({ unreadCount: 1, pending: [] });
    const pending = owner.markRead(command);
    expect(owner.getSnapshot()).toMatchObject({
      unreadCount: 0,
      pending: [{ status: "saving" }],
    });
    const receipt = await pending;
    expect(receipt.changedCount).toBe(1);
    expect(owner.getSnapshot()).toMatchObject({
      status: "ready",
      inbox: { scopeRevision: receipt.scopeRevision },
      unreadCount: 0,
      pending: [],
    });
    expect(
      owner.getSnapshot().rows.every((row) => row.isRead && !row.readPending),
    ).toBe(true);
    expect(current.journal.read()).toEqual([]);
  } finally {
    await f.dispose();
  }
});
it("recovers a scoped lost reply after replacement without acknowledging later arrivals or versions", async () => {
  const f = await setup();
  try {
    const first = await f.connect(),
      owner = first.owner();
    await owner.refresh();
    f.setReply("lost");
    await expect(owner.markRead(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(owner.getSnapshot()).toMatchObject({
      unreadCount: 0,
      pending: [{ command, status: "uncertain" }],
    });
    first.close();
    await f.database
      .sql(`UPDATE public.notifications SET version=3,parameters='{"version":1,"title":"Synthetic later content"}' WHERE id='${id(501)}';
      INSERT INTO public.notifications(id,recipient_id,kind,parameters) VALUES('${id(503)}','${id(1)}','system','{"version":1}');
      SELECT eb_private.fn_invitation_preferences_changed('${id(1)}','${id(2999)}');`);
    const before = await f.state(),
      current = await f.connect(),
      replacement = current.owner();
    await replacement.refresh();
    const receipt = await replacement.retry(command.requestId);
    expect(receipt.results[0]!.version).toBe(2);
    expect(await f.state()).toEqual(before);
    expect(replacement.getSnapshot()).toMatchObject({
      status: "ready",
      unreadCount: 1,
      pending: [],
    });
    expect(
      replacement
        .getSnapshot()
        .rows.find((row) => row.notification.id === id(501))!.notification
        .version,
    ).toBe(3);
    expect(
      replacement
        .getSnapshot()
        .rows.find((row) => row.notification.id === id(503))!.isRead,
    ).toBe(false);
    expect(current.journal.read()).toEqual([]);
  } finally {
    await f.dispose();
  }
});
it("preserves a stale selection conflict and refreshes the changed current row", async () => {
  const f = await setup();
  try {
    const current = await f.connect(),
      owner = current.owner();
    await owner.refresh();
    await f.database.sql(
      `UPDATE public.notifications SET version=2 WHERE id='${id(501)}';SELECT eb_private.fn_invitation_preferences_changed('${id(1)}','${id(2999)}');`,
    );
    await expect(owner.markRead(command)).rejects.toMatchObject({
      code: "version_conflict",
    });
    expect(owner.getSnapshot()).toMatchObject({
      status: "ready",
      unreadCount: 1,
      pending: [],
      conflicts: [{ command, error: { code: "version_conflict" } }],
    });
    expect(
      owner.getSnapshot().rows.find((row) => row.notification.id === id(501)),
    ).toMatchObject({
      isRead: false,
      notification: { version: 2, readAt: null },
    });
    expect(current.journal.read()).toEqual([]);
  } finally {
    await f.dispose();
  }
});
it.each(["session", "membership", "account"] as const)(
  "keeps scoped recovery after %s loss while withdrawing private history",
  async (kind) => {
    const f = await setup();
    try {
      const current = await f.connect(),
        owner = current.owner();
      await owner.refresh();
      f.setReply("lost");
      await expect(owner.markRead(command)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      await f.database.sql(
        kind === "session"
          ? `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`
          : kind === "membership"
            ? `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`
            : `DELETE FROM auth.users WHERE id='${id(1)}';`,
      );
      const before = await f.state();
      await expect(owner.retry(command.requestId)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(owner.getSnapshot()).toMatchObject({
        status: "denied",
        inbox: null,
        rows: [],
        pending: [
          {
            command,
            status: "uncertain",
            retryError: {
              code:
                kind === "membership"
                  ? "membership_required"
                  : "unauthenticated",
            },
          },
        ],
      });
      expect(current.journal.read()).toEqual([command]);
      expect(await f.state()).toEqual(before);
    } finally {
      await f.dispose();
    }
  },
);
it("acknowledges a selected later page and restarts pagination at the committed revision", async () => {
  const f = await setup();
  try {
    await f.database
      .sql(`DELETE FROM public.notifications WHERE recipient_id='${id(1)}';
      INSERT INTO public.notifications(id,recipient_id,kind,parameters,created_at) SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${id(1)}','system','{"version":1}','2026-11-15T00:00:00.000Z' FROM generate_series(1000,1219)n;`);
    const current = await f.connect(),
      owner = current.owner();
    await owner.refresh();
    expect(owner.getSnapshot().rows).toHaveLength(100);
    await owner.loadMore();
    expect(owner.getSnapshot().rows).toHaveLength(200);
    const target = owner.getSnapshot().rows[150]!.notification;
    const receipt = await owner.markRead({
      ...command,
      targets: [{ notificationId: target.id, expectedVersion: target.version }],
    });
    expect(owner.getSnapshot()).toMatchObject({
      inbox: { scopeRevision: receipt.scopeRevision, totalCount: 220 },
      unreadCount: 219,
    });
    expect(owner.getSnapshot().rows).toHaveLength(100);
    await owner.loadMore();
    expect(
      owner.getSnapshot().rows.find((row) => row.notification.id === target.id),
    ).toMatchObject({
      isRead: true,
      readPending: false,
      notification: { version: 2 },
    });
    await owner.loadMore();
    expect(owner.getSnapshot().rows).toHaveLength(220);
  } finally {
    await f.dispose();
  }
});
