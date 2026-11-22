import { isDeepStrictEqual } from "node:util";
import { expect, it } from "vitest";
import { z } from "zod";
import { markProvisioningFirstOwnerDispatched as dispatch } from "@essential-budget/core/hosted-provisioning-first-owner";
import { createProvisioningFirstOwnerJournal as create } from "../src/server/provisioning-first-owner-journal.js";
import { provisioningOriginRead } from "../src/provisioning-origin-sql.js";
import {
  provisioningFirstOwnerCatalog,
  provisioningFirstOwnerRead,
  provisioningFirstOwnerApply,
  provisioningFirstOwnerPrepare,
  provisioningFirstOwnerClaim,
  provisioningFirstOwnerFinalize,
  provisioningFirstOwnerHistoryCatalog,
  provisioningFirstOwnerHistoryRead,
  provisioningFirstOwnerHistoryList,
  provisioningFirstOwnerReplacementApply,
  provisioningFirstOwnerReplace,
  provisioningFirstOwnerSelectionApply,
  provisioningFirstOwnerSelect,
} from "../src/server/provisioning-first-owner-sql.js";
import {
  firstOwnerBuild,
  firstOwnerIntent,
  firstOwnerRecord,
  firstOwnerReplacementIntent,
  firstOwnerRetiredRecord,
  firstOwnerReplacementRecord,
  origin,
  record,
  credential,
  currentProject,
  instanceId,
} from "./provisioning-first-owner-fixture.js";
const signal = () => new AbortController().signal;
const bodySchema = z.object({
  query: z.string(),
  parameters: z.array(z.string()),
  read_only: z.boolean(),
});
function fixture(configuration: unknown = {}) {
  const owner = new AbortController(),
    build = firstOwnerBuild(),
    calls: { url: string; init: RequestInit }[] = [];
  const state = {
    column: false,
    historyColumn: false,
    retired: null as unknown,
    historyRows: [] as { requestId: string; retired: unknown }[],
    onHistoryPage: async () => {},
    selections: 0,
    grants: 0,
    superseded: null as unknown,
    onSelect: async () => {},
    replacements: 0,
    allocations: 0,
    owner: null as unknown,
    origin: { ...origin },
    instanceId,
    prepares: 0,
    claims: 0,
    finalizes: 0,
    permits: 0,
    writeStatus: 201,
    writeReply: undefined as unknown,
    onProject: async () => {},
    onCatalog: async () => {},
    onRead: async () => {},
    onPrepare: async () => {},
    onClaim: async () => {},
    onFinalize: async () => {},
    onHistory: async () => {},
    onReplace: async () => {},
  };
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      calls.push({ url, init });
      let result: unknown, status: number;
      if (init.method === "GET") {
        await state.onProject();
        result = currentProject;
        status = 200;
      } else {
        const body = bodySchema.parse(JSON.parse(String(init.body)));
        status = 201;
        if (body.query === provisioningOriginRead)
          result = [
            {
              format: 1,
              origin_id: state.origin.originId,
              created_at: state.origin.createdAt,
              intent: state.origin.intent,
              project: state.origin.project,
            },
          ];
        else if (body.query === provisioningFirstOwnerCatalog) {
          await state.onCatalog();
          result = state.column ? [{ supported: true }] : [];
        } else if (body.query === provisioningFirstOwnerRead) {
          await state.onRead();
          result = [
            {
              owner: state.owner,
              empty: state.owner === null,
              instance_id: state.instanceId,
            },
          ];
        } else if (body.query === provisioningFirstOwnerHistoryCatalog) {
          result = state.historyColumn ? [{ supported: true }] : [];
        } else if (body.query === provisioningFirstOwnerHistoryRead) {
          await state.onHistory();
          const retired =
            body.parameters[4] === firstOwnerIntent().requestId
              ? state.retired
              : body.parameters[4] === firstOwnerReplacementIntent().requestId
                ? state.superseded
                : null;
          result = [
            { retired, empty: retired === null, instance_id: state.instanceId },
          ];
        } else if (body.query === provisioningFirstOwnerHistoryList) {
          await state.onHistoryPage();
          result = [
            { instance_id: state.instanceId, entries: state.historyRows },
          ];
        } else if (body.query === provisioningFirstOwnerSelectionApply) {
          expect(body.read_only).toBe(false);
          expect(body.parameters[0]).toBe(provisioningFirstOwnerSelect);
          const data = JSON.parse(body.parameters[1]!) as {
            previous: unknown;
            selected: unknown;
          };
          state.selections++;
          if (
            state.writeStatus === 201 &&
            isDeepStrictEqual(state.owner, data.previous) &&
            isDeepStrictEqual(state.retired, data.selected)
          ) {
            state.superseded = firstOwnerRetiredRecord(data.previous);
            state.owner = {
              ...dispatch(firstOwnerRecord()),
              provisionedAt: "2026-11-17T12:00:03.000Z",
            };
            state.grants++;
          }
          await state.onSelect();
          result =
            state.writeReply === undefined
              ? [
                  {
                    selection:
                      state.superseded === null
                        ? null
                        : {
                            retired: state.superseded,
                            selected: state.retired,
                            current: state.owner,
                          },
                  },
                ]
              : state.writeReply;
          status = state.writeStatus;
        } else if (body.query === provisioningFirstOwnerReplacementApply) {
          expect(body.read_only).toBe(false);
          expect(body.parameters[0]).toBe(provisioningFirstOwnerReplace);
          const data = JSON.parse(body.parameters[1]!) as {
            previous: unknown;
            intent: unknown;
          };
          state.replacements++;
          if (
            state.writeStatus === 201 &&
            isDeepStrictEqual(state.owner, data.previous)
          ) {
            state.historyColumn = true;
            state.retired = firstOwnerRetiredRecord(data.previous);
            state.owner = {
              ...firstOwnerReplacementRecord(),
              intent: data.intent,
            };
            state.allocations++;
          }
          await state.onReplace();
          result =
            state.writeReply === undefined
              ? [
                  {
                    replacement:
                      state.retired === null
                        ? null
                        : { retired: state.retired, current: state.owner },
                  },
                ]
              : state.writeReply;
          status = state.writeStatus;
        } else {
          expect(body.query).toBe(provisioningFirstOwnerApply);
          expect(body.read_only).toBe(false);
          const data = JSON.parse(body.parameters[1]!) as {
            previous: unknown;
            next: unknown;
          };
          if (body.parameters[0] === provisioningFirstOwnerPrepare) {
            state.prepares++;
            if (state.writeStatus === 201) {
              state.column = true;
              state.owner ??= firstOwnerRecord();
            }
            await state.onPrepare();
            result = [{ owner: state.owner }];
          } else if (body.parameters[0] === provisioningFirstOwnerFinalize) {
            state.finalizes++;
            let completed: unknown = null;
            if (
              state.writeStatus === 201 &&
              isDeepStrictEqual(state.owner, data.previous)
            ) {
              state.owner = {
                ...dispatch(firstOwnerRecord()),
                provisionedAt: "2026-11-17T12:00:02.000Z",
              };
              completed = state.owner;
            }
            await state.onFinalize();
            result = [{ owner: completed }];
          } else {
            expect(body.parameters[0]).toBe(provisioningFirstOwnerClaim);
            state.claims++;
            let claimed: unknown = null;
            if (
              state.writeStatus === 201 &&
              isDeepStrictEqual(state.owner, data.previous)
            ) {
              state.owner = data.next;
              claimed = state.owner;
              state.permits++;
            }
            await state.onClaim();
            result = [{ owner: claimed }];
          }
          if (state.writeReply !== undefined) result = state.writeReply;
          status = state.writeStatus;
        }
      }
      const response = Response.json(result, { status });
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  };
  return {
    owner,
    build,
    calls,
    state,
    effects,
    journal: create(build, configuration, effects, owner.signal),
    renew: () => create(firstOwnerBuild(), configuration, effects, signal()),
  };
}
function prepared(f: ReturnType<typeof fixture>) {
  f.state.column = true;
  f.state.owner = firstOwnerRecord();
  return firstOwnerRecord();
}
it("reads an older origin without a journal column before preparation and grants one later claim", async () => {
  const f = fixture(),
    pending = f.journal.read(origin, record, credential, signal());
  expect(f.calls).toHaveLength(2);
  expect(await pending).toEqual({ origin, owner: null });
  expect(f.calls).toHaveLength(3);
  const saved = await f.journal.prepare(
    origin,
    record,
    firstOwnerIntent(),
    credential,
    signal(),
  );
  expect(saved).toEqual(firstOwnerRecord());
  expect(
    await f.journal.claim(origin, record, saved, credential, signal()),
  ).toEqual(dispatch(saved));
  expect(
    await f.journal.claim(origin, record, saved, credential, signal()),
  ).toBeNull();
  expect(f.state.permits).toBe(1);
  expect(f.state.claims).toBe(1);
});
it("captures the build, credentials and effect before asynchronous work", async () => {
  const f = fixture(),
    token = { ...credential };
  f.state.onProject = async () => {
    f.build.buildId = "c".repeat(64);
    f.build.migrations.migrations[0]!.sha256 = "c".repeat(64);
    token.managementToken = "changed";
    f.effects.fetch = async () => {
      throw new Error("replacement");
    };
  };
  expect(
    await f.journal.prepare(
      origin,
      record,
      firstOwnerIntent(),
      token,
      signal(),
    ),
  ).toEqual(firstOwnerRecord());
  expect(
    f.calls.every(
      (call) =>
        new Headers(call.init.headers).get("Authorization") ===
        "Bearer " + credential.managementToken,
    ),
  ).toBe(true);
});
it("existing reservations still run protected preparation to synchronize committed identity history", async () => {
  const f = fixture(),
    saved = prepared(f),
    completed = {
      ...dispatch(saved),
      provisionedAt: "2026-11-17T12:00:02.000Z",
    };
  f.state.onPrepare = async () => {
    f.state.owner = completed;
  };
  expect(
    await f.journal.prepare(
      origin,
      record,
      firstOwnerIntent(),
      credential,
      signal(),
    ),
  ).toEqual(completed);
  expect(f.state.prepares).toBe(1);
});
it("stale preparation acknowledgments cannot erase previously observed dispatch history", async () => {
  const f = fixture(),
    saved = prepared(f);
  f.state.owner = dispatch(saved);
  f.state.writeReply = [{ owner: saved }];
  expect(
    await f.journal.prepare(
      origin,
      record,
      firstOwnerIntent(),
      credential,
      signal(),
    ),
  ).toEqual(dispatch(saved));
});
it("caller-known dispatched history vetoes a new claim despite a regressed remote read", async () => {
  const f = fixture(),
    saved = prepared(f);
  expect(
    await f.journal.claim(
      origin,
      record,
      dispatch(saved),
      credential,
      signal(),
    ),
  ).toBeNull();
  expect(f.state.claims).toBe(0);
});
it("a lost committed preparation reply resumes the same reserved identity", async () => {
  const f = fixture();
  f.state.onPrepare = async () => {
    throw new Error("private lost reply");
  };
  await expect(
    f.journal.prepare(origin, record, firstOwnerIntent(), credential, signal()),
  ).rejects.toThrow(/^retry_later$/);
  f.state.onPrepare = async () => {};
  expect(
    await f
      .renew()
      .prepare(origin, record, firstOwnerIntent(), credential, signal()),
  ).toEqual(firstOwnerRecord());
});
it("a lost committed claim reply yields only reconciliation after renewal", async () => {
  const f = fixture(),
    saved = prepared(f);
  f.state.onClaim = async () => {
    throw new Error("private lost reply");
  };
  await expect(
    f.journal.claim(origin, record, saved, credential, signal()),
  ).rejects.toThrow(/^retry_later$/);
  f.state.onClaim = async () => {};
  expect(
    await f.renew().claim(origin, record, saved, credential, signal()),
  ).toBeNull();
  expect(f.state.claims).toBe(1);
});
it("concurrent owners cannot both receive one application dispatch permit", async () => {
  const f = fixture(),
    saved = prepared(f),
    other = f.renew();
  const results = await Promise.all([
    f.journal.claim(origin, record, saved, credential, signal()),
    other.claim(origin, record, saved, credential, signal()),
  ]);
  expect(results.filter((result) => result !== null)).toHaveLength(1);
  expect(f.state.permits).toBe(1);
});
it("a confirmed no-permit reply cannot be substituted with a locally constructed dispatched record", async () => {
  const f = fixture(),
    saved = prepared(f);
  f.state.writeReply = [{ owner: null }];
  expect(
    await f.journal.claim(origin, record, saved, credential, signal()),
  ).toBeNull();
});
it("foreign committed claim data is refused instead of authorizing a different identity", async () => {
  const f = fixture(),
    saved = prepared(f);
  f.state.writeReply = [
    {
      owner: {
        ...dispatch(saved),
        userId: "00000000-0000-4000-8000-000000000009",
      },
    },
  ];
  await expect(
    f.journal.claim(origin, record, saved, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
});
it("missing or malformed remote records cannot authorize a claim", async () => {
  const f = fixture(),
    saved = firstOwnerRecord();
  await expect(
    f.journal.claim(origin, record, saved, credential, signal()),
  ).rejects.toThrow("not_found");
  f.state.column = true;
  f.state.owner = { private: "bad record" };
  await expect(
    f.journal.claim(origin, record, saved, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(f.state.claims).toBe(0);
});
it("an existing different intent refuses preparation before a write", async () => {
  const f = fixture();
  prepared(f);
  await expect(
    f.journal.prepare(
      origin,
      record,
      { ...firstOwnerIntent(), email: "different@example.invalid" },
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.state.prepares).toBe(0);
});
it("a replaced remote original is refused before catalog or mutation work", async () => {
  const f = fixture();
  f.state.origin.originId = "00000000-0000-4000-8000-000000000009";
  await expect(
    f.journal.prepare(origin, record, firstOwnerIntent(), credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.calls).toHaveLength(2);
});
it("prepare conflicts and malformed acknowledgments retain stable distinct errors", async () => {
  const f = fixture();
  f.state.writeReply = [{ owner: null }];
  await expect(
    f.journal.prepare(origin, record, firstOwnerIntent(), credential, signal()),
  ).rejects.toThrow("recovery_required");
  f.state.writeReply = [{ owner: { private: "bad" } }];
  await expect(
    f.journal.prepare(origin, record, firstOwnerIntent(), credential, signal()),
  ).rejects.toThrow("capability_unavailable");
});
it.each([
  [401, "denied"],
  [403, "denied"],
  [429, "retry_later"],
  [500, "retry_later"],
] as const)(
  "write status %s is bounded and never exposes provider diagnostics",
  async (status, code) => {
    const f = fixture();
    f.state.writeStatus = status;
    f.state.writeReply = { private: "provider-value" };
    await expect(
      f.journal.prepare(
        origin,
        record,
        firstOwnerIntent(),
        credential,
        signal(),
      ),
    ).rejects.toThrow(new RegExp("^" + code + "$"));
    expect(f.state.prepares).toBe(1);
  },
);
it("a stalled catalog read has one deadline and no write", async () => {
  const f = fixture({ timeoutMs: 20 });
  f.state.onCatalog = () => new Promise(() => {});
  await expect(
    f.journal.prepare(origin, record, firstOwnerIntent(), credential, signal()),
  ).rejects.toThrow("retry_later");
  expect(f.state.prepares).toBe(0);
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it.each(["caller", "owner"] as const)(
  "%s retirement after a committed claim suppresses the permit",
  async (which) => {
    const f = fixture(),
      saved = prepared(f),
      caller = new AbortController();
    f.state.onClaim = async () => {
      (which === "caller" ? caller : f.owner).abort();
    };
    await expect(
      f.journal.claim(origin, record, saved, credential, caller.signal),
    ).rejects.toThrow("cancelled");
    expect(f.state.owner).toEqual(dispatch(saved));
    f.state.onClaim = async () => {};
    expect(
      await f.renew().claim(origin, record, saved, credential, signal()),
    ).toBeNull();
  },
);
it("retirement during outer HTTP cleanup suppresses a completed claim", async () => {
  const f = fixture(),
    saved = prepared(f);
  f.state.onClaim = async () => {
    f.calls
      .at(-1)!
      .init.signal!.addEventListener(
        "abort",
        () => queueMicrotask(() => f.owner.abort()),
        { once: true },
      );
  };
  await expect(
    f.journal.claim(origin, record, saved, credential, signal()),
  ).rejects.toThrow("cancelled");
});
it("already retired owners and wrong builds cannot start a request", async () => {
  const f = fixture();
  f.owner.abort();
  await expect(
    f.journal.read(origin, record, credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(() =>
    create(
      { ...firstOwnerBuild(), buildId: "c".repeat(64) },
      {},
      f.effects,
      signal(),
    ).prepare(origin, record, firstOwnerIntent(), credential, signal()),
  ).toThrow("duplicate_request_mismatch");
  expect(f.calls).toHaveLength(0);
});
it("finalizes only a committed dispatched reservation and returns the database completion", async () => {
  const f = fixture(),
    saved = dispatch(prepared(f));
  f.state.owner = saved;
  const completed = await f.journal.finalize(
    origin,
    record,
    saved,
    credential,
    signal(),
  );
  expect(completed.provisionedAt).toBe("2026-11-17T12:00:02.000Z");
  expect(completed).toEqual(f.state.owner);
  expect(f.state.finalizes).toBe(1);
  expect(f.state.claims).toBe(0);
  expect(
    await f.journal.finalize(origin, record, saved, credential, signal()),
  ).toEqual(completed);
});
it("a lost finalization reply resumes the stored receipt", async () => {
  const f = fixture(),
    saved = dispatch(prepared(f));
  f.state.owner = saved;
  f.state.onFinalize = async () => {
    throw new Error("private lost completion");
  };
  await expect(
    f.journal.finalize(origin, record, saved, credential, signal()),
  ).rejects.toThrow(/^retry_later$/);
  f.state.onFinalize = async () => {};
  expect(
    (await f.renew().finalize(origin, record, saved, credential, signal()))
      .provisionedAt,
  ).not.toBeNull();
});
it("missing owner progress and unrelated completed history cannot finalize", async () => {
  const f = fixture(),
    saved = dispatch(firstOwnerRecord());
  await expect(
    f.journal.finalize(origin, record, saved, credential, signal()),
  ).rejects.toThrow("not_found");
  prepared(f);
  f.state.owner = {
    ...saved,
    userId: "00000000-0000-4000-8000-000000000099",
    provisionedAt: "2026-11-17T12:00:02.000Z",
  };
  await expect(
    f.journal.finalize(origin, record, saved, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.state.finalizes).toBe(0);
});
it("finalization refuses undispatched input without network access", () => {
  const f = fixture();
  expect(() =>
    f.journal.finalize(
      origin,
      record,
      firstOwnerRecord(),
      credential,
      signal(),
    ),
  ).toThrow("invalid_input");
  expect(f.calls).toHaveLength(0);
});
it("a refused or incomplete final commit cannot be substituted with known local history", async () => {
  const f = fixture(),
    saved = dispatch(prepared(f)),
    complete = { ...saved, provisionedAt: "2026-11-17T12:00:02.000Z" };
  f.state.owner = complete;
  f.state.writeReply = [{ owner: null }];
  await expect(
    f.journal.finalize(origin, record, complete, credential, signal()),
  ).rejects.toThrow("recovery_required");
  f.state.writeReply = [{ owner: saved }];
  await expect(
    f.journal.finalize(origin, record, complete, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
});
it.each(["caller", "owner"] as const)(
  "%s retirement after finalization keeps the receipt but suppresses successful delivery",
  async (who) => {
    const f = fixture(),
      saved = dispatch(prepared(f)),
      caller = new AbortController();
    f.state.owner = saved;
    f.state.onFinalize = async () => {
      (who === "caller" ? caller : f.owner).abort();
    };
    await expect(
      f.journal.finalize(origin, record, saved, credential, caller.signal),
    ).rejects.toThrow("cancelled");
    f.state.onFinalize = async () => {};
    expect(
      (await f.renew().finalize(origin, record, saved, credential, signal()))
        .provisionedAt,
    ).not.toBeNull();
  },
);
it("finalization retirement during final transport cleanup suppresses the result", async () => {
  const f = fixture(),
    saved = dispatch(prepared(f));
  f.state.owner = saved;
  f.state.onFinalize = async () => {
    f.calls
      .at(-1)!
      .init.signal!.addEventListener(
        "abort",
        () => queueMicrotask(() => f.owner.abort()),
        { once: true },
      );
  };
  await expect(
    f.journal.finalize(origin, record, saved, credential, signal()),
  ).rejects.toThrow("cancelled");
});
it("reads missing or exact archived attempts without creating metadata", async () => {
  const f = fixture(),
    id = firstOwnerIntent().requestId;
  expect(
    await f.journal.readAttempt(origin, record, id, credential, signal()),
  ).toBeNull();
  f.state.historyColumn = true;
  f.state.retired = firstOwnerRetiredRecord();
  expect(
    await f.journal.readAttempt(origin, record, id, credential, signal()),
  ).toEqual(firstOwnerRetiredRecord());
  expect(
    await f.journal.readAttempt(
      origin,
      record,
      "00000000-0000-4000-8000-000000000099",
      credential,
      signal(),
    ),
  ).toBeNull();
  expect(f.state.replacements).toBe(0);
});
it("invalid historical request IDs fail before I/O and corrupt history stays distinct from absence", async () => {
  const f = fixture();
  expect(() =>
    f.journal.readAttempt(origin, record, "bad", credential, signal()),
  ).toThrow("invalid_input");
  expect(f.calls).toHaveLength(0);
  f.state.historyColumn = true;
  f.state.retired = { private: "bad" };
  await expect(
    f.journal.readAttempt(
      origin,
      record,
      firstOwnerIntent().requestId,
      credential,
      signal(),
    ),
  ).rejects.toThrow("capability_unavailable");
});
it("explicit replacement returns the archived original and a different unclaimed identity", async () => {
  const f = fixture(),
    old = prepared(f),
    nextIntent = firstOwnerReplacementIntent();
  const result = await f.journal.replace(
    origin,
    record,
    old,
    nextIntent,
    credential,
    signal(),
  );
  expect(result).toEqual({
    retired: firstOwnerRetiredRecord(old),
    current: firstOwnerReplacementRecord(),
  });
  expect(f.state.allocations).toBe(1);
  expect(f.state.claims).toBe(0);
  expect(
    await f.journal.replace(
      origin,
      record,
      old,
      nextIntent,
      credential,
      signal(),
    ),
  ).toEqual(result);
  expect(f.state.allocations).toBe(1);
});
it("a lost committed replacement reply recovers the same archive and new identity", async () => {
  const f = fixture(),
    old = prepared(f);
  f.state.onReplace = async () => {
    throw new Error("private lost replacement reply");
  };
  await expect(
    f.journal.replace(
      origin,
      record,
      old,
      firstOwnerReplacementIntent(),
      credential,
      signal(),
    ),
  ).rejects.toThrow("retry_later");
  f.state.onReplace = async () => {};
  expect(
    (
      await f
        .renew()
        .replace(
          origin,
          record,
          old,
          firstOwnerReplacementIntent(),
          credential,
          signal(),
        )
    ).current,
  ).toEqual(firstOwnerReplacementRecord());
  expect(f.state.allocations).toBe(1);
});
it("replacement archives newer remote dispatch history rather than the stale caller snapshot", async () => {
  const f = fixture(),
    old = prepared(f);
  f.state.owner = dispatch(old);
  expect(
    (
      await f.journal.replace(
        origin,
        record,
        old,
        firstOwnerReplacementIntent(),
        credential,
        signal(),
      )
    ).retired.owner,
  ).toEqual(dispatch(old));
});
it("a replacement replay preserves later observed new-account progress", async () => {
  const f = fixture(),
    old = prepared(f);
  f.state.retired = firstOwnerRetiredRecord(old);
  f.state.historyColumn = true;
  f.state.owner = {
    ...dispatch(firstOwnerReplacementRecord()),
    provisionedAt: "2026-11-17T12:00:03.000Z",
  };
  f.state.writeReply = [
    {
      replacement: {
        retired: f.state.retired,
        current: firstOwnerReplacementRecord(),
      },
    },
  ];
  expect(
    (
      await f.journal.replace(
        origin,
        record,
        old,
        firstOwnerReplacementIntent(),
        credential,
        signal(),
      )
    ).current,
  ).toEqual(f.state.owner);
  expect(f.state.allocations).toBe(0);
});
it("missing or regressed archival evidence refuses replacement replay before a write", async () => {
  const f = fixture(),
    old = dispatch(prepared(f));
  f.state.owner = firstOwnerReplacementRecord();
  await expect(
    f.journal.replace(
      origin,
      record,
      old,
      firstOwnerReplacementIntent(),
      credential,
      signal(),
    ),
  ).rejects.toThrow("recovery_required");
  f.state.historyColumn = true;
  f.state.retired = firstOwnerRetiredRecord(firstOwnerRecord());
  await expect(
    f.journal.replace(
      origin,
      record,
      old,
      firstOwnerReplacementIntent(),
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.state.replacements).toBe(0);
});
it("a missing or foreign current reservation cannot be replaced", async () => {
  const f = fixture(),
    old = firstOwnerRecord();
  await expect(
    f.journal.replace(
      origin,
      record,
      old,
      firstOwnerReplacementIntent(),
      credential,
      signal(),
    ),
  ).rejects.toThrow("not_found");
  prepared(f);
  f.state.owner = {
    ...firstOwnerReplacementRecord(),
    intent: {
      ...firstOwnerReplacementIntent(),
      email: "foreign@example.invalid",
    },
  };
  await expect(
    f.journal.replace(
      origin,
      record,
      old,
      firstOwnerReplacementIntent(),
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.state.replacements).toBe(0);
});
it("completed input and reused intent cannot start a replacement request", () => {
  const f = fixture();
  expect(() =>
    f.journal.replace(
      origin,
      record,
      {
        ...dispatch(firstOwnerRecord()),
        provisionedAt: "2026-11-17T12:00:02.000Z",
      },
      firstOwnerReplacementIntent(),
      credential,
      signal(),
    ),
  ).toThrow("recovery_required");
  expect(() =>
    f.journal.replace(
      origin,
      record,
      firstOwnerRecord(),
      firstOwnerIntent(),
      credential,
      signal(),
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(f.calls).toHaveLength(0);
});
it("concurrent identical replacement requests observe one new reservation", async () => {
  const f = fixture(),
    old = prepared(f),
    other = f.renew(),
    values = await Promise.all([
      f.journal.replace(
        origin,
        record,
        old,
        firstOwnerReplacementIntent(),
        credential,
        signal(),
      ),
      other.replace(
        origin,
        record,
        old,
        firstOwnerReplacementIntent(),
        credential,
        signal(),
      ),
    ]);
  expect(values[0]).toEqual(values[1]);
  expect(f.state.allocations).toBe(1);
});
it("refused and malformed replacement acknowledgments cannot fabricate a new reservation", async () => {
  const f = fixture(),
    old = prepared(f);
  f.state.writeReply = [{ replacement: null }];
  await expect(
    f.journal.replace(
      origin,
      record,
      old,
      firstOwnerReplacementIntent(),
      credential,
      signal(),
    ),
  ).rejects.toThrow("recovery_required");
  f.state.writeReply = [{ replacement: { private: "bad" } }];
  await expect(
    f.journal.replace(
      origin,
      record,
      old,
      firstOwnerReplacementIntent(),
      credential,
      signal(),
    ),
  ).rejects.toThrow("capability_unavailable");
});
it.each(["caller", "owner"] as const)(
  "%s retirement after replacement suppresses delivery while preserving remote recovery",
  async (who) => {
    const f = fixture(),
      old = prepared(f),
      caller = new AbortController();
    f.state.onReplace = async () => {
      (who === "caller" ? caller : f.owner).abort();
    };
    await expect(
      f.journal.replace(
        origin,
        record,
        old,
        firstOwnerReplacementIntent(),
        credential,
        caller.signal,
      ),
    ).rejects.toThrow("cancelled");
    f.state.onReplace = async () => {};
    expect(
      (
        await f
          .renew()
          .replace(
            origin,
            record,
            old,
            firstOwnerReplacementIntent(),
            credential,
            signal(),
          )
      ).current,
    ).toEqual(firstOwnerReplacementRecord());
    expect(f.state.allocations).toBe(1);
  },
);
it("retirement during replacement transport cleanup prevents successful delivery", async () => {
  const f = fixture(),
    old = prepared(f);
  f.state.onReplace = async () => {
    f.calls
      .at(-1)!
      .init.signal!.addEventListener(
        "abort",
        () => queueMicrotask(() => f.owner.abort()),
        { once: true },
      );
  };
  await expect(
    f.journal.replace(
      origin,
      record,
      old,
      firstOwnerReplacementIntent(),
      credential,
      signal(),
    ),
  ).rejects.toThrow("cancelled");
});
it("an older original has an empty history page without querying an absent table", async () => {
  const f = fixture();
  expect(
    await f.journal.history(origin, record, null, credential, signal()),
  ).toEqual({ entries: [], nextCursor: null });
  expect(
    f.calls.some((call) => String(call.init.body).includes("LIMIT 31")),
  ).toBe(false);
});
it("history continuation refuses a disappeared table rather than silently ending the list", async () => {
  const f = fixture(),
    cursor = {
      retiredAt: firstOwnerRetiredRecord().retiredAt,
      requestId: firstOwnerIntent().requestId,
    };
  await expect(
    f.journal.history(origin, record, cursor, credential, signal()),
  ).rejects.toThrow("recovery_required");
});
it("a bounded history page exposes only validated current-original archival entries", async () => {
  const f = fixture(),
    retired = firstOwnerRetiredRecord();
  f.state.historyColumn = true;
  f.state.historyRows = [
    { requestId: retired.owner.intent.requestId, retired },
  ];
  expect(
    await f.journal.history(origin, record, null, credential, signal()),
  ).toEqual({ entries: [retired], nextCursor: null });
  f.state.historyRows = [
    { requestId: retired.owner.intent.requestId, retired: null },
  ];
  await expect(
    f.journal.history(origin, record, null, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
});
it("invalid history cursors cannot start network work", () => {
  const f = fixture();
  expect(() =>
    f.journal.history(origin, record, { page: 2 }, credential, signal()),
  ).toThrow("invalid_input");
  expect(f.calls).toHaveLength(0);
});
it("history data returned after owner retirement cannot escape its lifetime", async () => {
  const f = fixture();
  f.state.historyColumn = true;
  f.state.onHistoryPage = async () => {
    f.owner.abort();
  };
  await expect(
    f.journal.history(origin, record, null, credential, signal()),
  ).rejects.toThrow("cancelled");
});
function selectionFixture() {
  const f = fixture(),
    previous = firstOwnerReplacementRecord(),
    selected = firstOwnerRetiredRecord();
  f.state.column = true;
  f.state.historyColumn = true;
  f.state.owner = previous;
  f.state.retired = selected;
  return {
    ...f,
    previous,
    selected,
    complete: (caller = signal()) =>
      f.journal.completeAttempt(
        origin,
        record,
        previous,
        selected,
        credential,
        caller,
      ),
  };
}
it("explicit prior completion freshly reads the exact archive and returns both committed archives", async () => {
  const f = selectionFixture(),
    completed = await f.complete();
  expect(completed.current.provisionedAt).not.toBeNull();
  expect(completed.selected).toEqual(f.selected);
  expect(completed.retired.owner).toEqual(f.previous);
  expect(f.state.selections).toBe(1);
  expect(f.state.grants).toBe(1);
  expect(f.state.allocations).toBe(0);
  expect(f.state.claims).toBe(0);
  expect(
    f.calls.every((call) => call.url.startsWith("https://api.supabase.com/")),
  ).toBe(true);
});
it("a lost selected-completion reply replays the same transition without another grant", async () => {
  const f = selectionFixture();
  f.state.onSelect = async () => {
    throw new Error("synthetic lost reply");
  };
  await expect(f.complete()).rejects.toThrow("retry_later");
  f.state.onSelect = async () => {};
  const completed = await f
    .renew()
    .completeAttempt(
      origin,
      record,
      f.previous,
      f.selected,
      credential,
      signal(),
    );
  expect(completed.current).toEqual(f.state.owner);
  expect(f.state.grants).toBe(1);
  expect(f.state.selections).toBe(2);
});
it("selection retains newer current dispatch evidence in the archive", async () => {
  const f = selectionFixture();
  f.state.owner = dispatch(f.previous);
  expect((await f.complete()).retired.owner.dispatched).toBe(true);
});
it("selection cannot erase caller-known current dispatch evidence", async () => {
  const f = selectionFixture();
  await expect(
    f.journal.completeAttempt(
      origin,
      record,
      dispatch(f.previous),
      f.selected,
      credential,
      signal(),
    ),
  ).rejects.toThrow("recovery_required");
  expect(f.state.grants).toBe(0);
});
it.each([
  "missing active",
  "missing selected",
  "changed retirement",
  "undispatched selected",
] as const)("selection refuses %s before a write", async (kind) => {
  const f = selectionFixture();
  if (kind === "missing active") f.state.owner = null;
  else if (kind === "missing selected") f.state.retired = null;
  else if (kind === "changed retirement")
    f.state.retired = { ...f.selected, retiredAt: "2026-11-17T12:00:04.000Z" };
  else f.state.retired = firstOwnerRetiredRecord(firstOwnerRecord());
  await expect(f.complete()).rejects.toThrow(
    kind === "missing active"
      ? "not_found"
      : kind === "missing selected"
        ? "recovery_required"
        : "duplicate_request_mismatch",
  );
  expect(f.state.selections).toBe(0);
});
it.each([
  "uncompleted selected",
  "missing superseded",
  "regressed superseded",
  "foreign active",
] as const)(
  "selection replay refuses %s evidence before another write",
  async (kind) => {
    const f = selectionFixture();
    await f.complete();
    if (kind === "uncompleted selected") f.state.owner = f.selected.owner;
    else if (kind === "missing superseded") f.state.superseded = null;
    else if (kind === "regressed superseded") {
      await expect(
        f.journal.completeAttempt(
          origin,
          record,
          dispatch(f.previous),
          f.selected,
          credential,
          signal(),
        ),
      ).rejects.toThrow("duplicate_request_mismatch");
      expect(f.state.selections).toBe(1);
      return;
    } else
      f.state.owner = {
        ...dispatch(f.previous),
        intent: {
          ...f.previous.intent,
          requestId: "00000000-0000-4000-8000-000000000099",
        },
      };
    await expect(f.complete()).rejects.toThrow(
      kind === "foreign active"
        ? "duplicate_request_mismatch"
        : "recovery_required",
    );
    expect(f.state.selections).toBe(1);
  },
);
it("invalid prior selections cannot start I/O", () => {
  const f = selectionFixture();
  expect(() =>
    f.journal.completeAttempt(
      origin,
      record,
      f.previous,
      firstOwnerRetiredRecord(firstOwnerRecord()),
      credential,
      signal(),
    ),
  ).toThrow("recovery_required");
  expect(f.calls).toHaveLength(0);
});
it("competing identical journal selections converge without another grant", async () => {
  const f = selectionFixture(),
    [first, second] = await Promise.all([f.complete(), f.complete()]);
  expect(first).toEqual(second);
  expect(f.state.grants).toBe(1);
});
it.each(["refused", "malformed", "changed archive", "uncompleted"] as const)(
  "selection rejects a %s acknowledgment",
  async (kind) => {
    const f = selectionFixture();
    const completed = {
      ...f.selected.owner,
      provisionedAt: "2026-11-17T12:00:03.000Z",
    };
    f.state.writeReply =
      kind === "refused"
        ? [{ selection: null }]
        : kind === "malformed"
          ? [{}]
          : [
              {
                selection: {
                  retired: firstOwnerRetiredRecord(f.previous),
                  selected:
                    kind === "changed archive"
                      ? { ...f.selected, retiredAt: "2026-11-17T12:00:04.000Z" }
                      : f.selected,
                  current:
                    kind === "uncompleted" ? f.selected.owner : completed,
                },
              },
            ];
    await expect(f.complete()).rejects.toThrow(
      kind === "malformed"
        ? "capability_unavailable"
        : kind === "changed archive"
          ? "duplicate_request_mismatch"
          : "recovery_required",
    );
  },
);
it("selection replay refuses a changed completed timestamp rather than losing historical knowledge", async () => {
  const f = selectionFixture(),
    completed = await f.complete();
  f.state.writeReply = [
    {
      selection: {
        ...completed,
        current: {
          ...completed.current,
          provisionedAt: "2026-11-17T12:00:04.000Z",
        },
      },
    },
  ];
  await expect(f.complete()).rejects.toThrow("duplicate_request_mismatch");
});
it.each(["caller", "owner"] as const)(
  "%s retirement during selection suppresses its committed reply",
  async (kind) => {
    const f = selectionFixture(),
      caller = new AbortController();
    f.state.onSelect = async () => {
      (kind === "caller" ? caller : f.owner).abort();
    };
    await expect(f.complete(caller.signal)).rejects.toThrow("cancelled");
  },
);
it("selection cancellation while waiting for archive data cannot issue a write", async () => {
  const f = selectionFixture(),
    caller = new AbortController();
  f.state.onHistory = async () => {
    caller.abort();
  };
  await expect(f.complete(caller.signal)).rejects.toThrow("cancelled");
  expect(f.state.selections).toBe(0);
});
it("retirement during selection transport cleanup suppresses its completed result", async () => {
  const f = selectionFixture();
  f.state.onSelect = async () => {
    f.calls
      .at(-1)!
      .init.signal!.addEventListener(
        "abort",
        () => queueMicrotask(() => f.owner.abort()),
        { once: true },
      );
  };
  await expect(f.complete()).rejects.toThrow("cancelled");
});
it("a stalled selected archive read has a bounded deadline and cannot write", async () => {
  const f = fixture({ timeoutMs: 20 });
  f.state.column = true;
  f.state.historyColumn = true;
  f.state.owner = firstOwnerReplacementRecord();
  f.state.retired = firstOwnerRetiredRecord();
  f.state.onHistory = () => new Promise<void>(() => {});
  await expect(
    f.journal.completeAttempt(
      origin,
      record,
      firstOwnerReplacementRecord(),
      firstOwnerRetiredRecord(),
      credential,
      signal(),
    ),
  ).rejects.toThrow("retry_later");
  expect(f.state.selections).toBe(0);
});
