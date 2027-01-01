import {
  prepareProvisioningFunctionStage,
  markProvisioningFunctionStageDispatched,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { createProvisioningRelease } from "@essential-budget/core/hosted-provisioning-release";
import { hostedFunctionCatalog } from "@essential-budget/core/hosted-function-artifacts";
import { selectMigrations } from "@essential-budget/core/database-migrations";
import {
  createHostedFunctionRuntimeBuild,
  hostedFunctionRuntimePlaceholder,
} from "@essential-budget/core/hosted-function-runtime";
import { createProvisioningInitializer } from "../src/server/provisioning-initializer.js";
import {
  initializerFixture as fixture,
  secretKey,
  publishableKey,
  origin,
  record,
  credential,
  signal,
  functionRows,
  fingerprint,
  uuid,
} from "./provisioning-initializer-fixture.js";
it("initializes the selected original through real coordinators and returns only public connection/runtime observations", async () => {
  const f = fixture(),
    result = await f.run();
  expect(result.origin).toEqual(origin);
  expect(result.stage).toEqual(f.state.remote);
  expect(result.stage.publication).toEqual({ dispatched: true, matched: true });
  expect(result.functions).toHaveLength(10);
  expect(result.connection).toEqual({
    id: origin.originId,
    name: record.intent.groupName,
    projectReference: record.project.reference,
    publishableKey,
  });
  expect(f.state.uploads.size).toBe(10);
  expect([...f.state.uploads.values()]).toEqual(Array(10).fill(1));
  expect(f.state.publications).toBe(1);
  expect(f.state.migrationWrites).toBe(1);
  expect(f.state.vaultWrites).toBe(1);
  expect(f.state.prepared).toBe(1);
  expect(f.state.nonces).toBe(11);
  for (const secret of [secretKey, credential.managementToken])
    expect(JSON.stringify(result)).not.toContain(secret);
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
  expect(
    f.calls.some(
      (call) =>
        call.url.endsWith("/v1/projects") || call.url.includes("/auth/v1/"),
    ),
  ).toBe(false);
  expect(f.events.indexOf("migration-write")).toBeLessThan(
    f.events.indexOf("auth:PATCH"),
  );
  expect(f.events.indexOf("publish")).toBeLessThan(
    f.events.indexOf("vault-write"),
  );
  expect(f.events.indexOf("vault-write")).toBeLessThan(
    f.events.indexOf("runtime"),
  );
  // The release row is the last request, after the runtime proof and the settings and key checks.
  expect(f.state.releaseWrites).toBe(1);
  expect(f.state.releases).toEqual([
    {
      ordinal: 1,
      buildId: f.build.buildId,
      migrationCount: selectMigrations(f.build.migrations.manifest, "hosted")
        .length,
      functionFingerprint: fingerprint,
    },
  ]);
  expect(f.events.at(-1)).toBe("release-write");
  expect(f.events.lastIndexOf("keys")).toBeLessThan(
    f.events.indexOf("release-write"),
  );
});
it("repeats current checks without re-creating a stage, migration, upload or publication", async () => {
  const f = fixture(),
    first = await f.run(),
    second = await f.renew().initialize(record, credential, signal());
  expect(second.stage).toEqual(first.stage);
  expect(second.connection).toEqual(first.connection);
  expect(second.functions[0]!.nonce).not.toBe(first.functions[0]!.nonce);
  expect([...f.state.uploads.values()]).toEqual(Array(10).fill(1));
  expect(f.state.publications).toBe(1);
  expect(f.state.migrationWrites).toBe(1);
  expect(f.state.prepared).toBe(1);
  expect(f.state.nonces).toBe(21);
  expect(f.state.vaultWrites).toBe(2);
  expect(f.state.releaseWrites).toBe(2);
  expect(f.state.releases).toHaveLength(1);
});
it("refuses to report setup complete over a ledger holding another release, leaving it unchanged", async () => {
  const f = fixture(),
    other = {
      ordinal: 1,
      buildId: "e".repeat(64),
      migrationCount: 1,
      functionFingerprint: "e".repeat(64),
    };
  f.state.releases = [other];
  await expect(f.run()).rejects.toThrow(/^recovery_required$/);
  expect(f.state.releaseWrites).toBe(1);
  expect(f.state.releases).toEqual([other]);
});
it.each([
  "origin-claim",
  "migration-write",
  "stage-write",
  "publish",
  "vault-write",
  "release-write",
])("recovers the committed original after a lost %s reply", async (event) => {
  const f = fixture();
  f.state.onResponse = async (current) => {
    if (current === event) {
      f.state.onResponse = async () => {};
      throw new Error("private upstream outcome");
    }
  };
  await expect(f.run()).rejects.toThrow(/^retry_later$/);
  const result = await f.renew().initialize(record, credential, signal());
  expect(result.functions).toHaveLength(10);
  expect(f.events.filter((value) => value === "origin-claim")).toHaveLength(1);
  expect(f.state.migrationWrites).toBe(1);
  expect(f.state.prepared).toBe(1);
  expect(f.state.publications).toBe(1);
  expect([...f.state.uploads.values()]).toEqual(Array(10).fill(1));
  expect(f.state.releases).toHaveLength(1);
});
it("a lost upload reply remains uncertain and never dispatches another upload on resume", async () => {
  const f = fixture();
  f.state.onResponse = async (event) => {
    if (event === "upload:images") throw new Error("lost upload reply");
  };
  await expect(f.run()).rejects.toThrow("retry_later");
  f.state.onResponse = async () => {};
  await expect(
    f.renew().initialize(record, credential, signal()),
  ).rejects.toThrow("recovery_required");
  expect([...f.state.uploads.entries()]).toEqual([["images", 1]]);
  expect(f.state.remote!.stages.images).toEqual({
    dispatched: true,
    receipt: null,
  });
  expect(f.state.publications).toBe(0);
  expect(f.state.vaultWrites).toBe(0);
});
it("recovers a locally committed receipt after its acknowledgment is lost without re-uploading", async () => {
  const f = fixture();
  f.state.onStore = async (operation) => {
    if (operation === "observe") {
      f.state.onStore = async () => {};
      throw new Error("lost local receipt acknowledgement");
    }
  };
  await expect(f.run()).rejects.toThrow("retry_later");
  expect(f.state.local!.stages.images.receipt).not.toBeNull();
  expect(f.state.remote!.stages.images.receipt).toBeNull();
  expect((await f.run()).functions).toHaveLength(10);
  expect([...f.state.uploads.values()]).toEqual(Array(10).fill(1));
});
it("missing remote history cannot be replaced by a new deployment when local history survives", async () => {
  const f = fixture();
  await f.run();
  const local = f.state.local;
  f.state.remote = null;
  await expect(f.run()).rejects.toThrow("recovery_required");
  expect(f.state.local).toBe(local);
  expect(f.state.prepared).toBe(1);
  expect(f.state.nonces).toBe(11);
  expect(f.state.publications).toBe(1);
});
it("existing catalog functions without the original journal cannot be overwritten by initial setup", async () => {
  const f = fixture();
  f.state.functions = functionRows();
  await expect(f.run()).rejects.toThrow("recovery_required");
  expect(f.state.remote).toBeNull();
  expect(f.state.uploads.size).toBe(0);
  expect(f.state.publications).toBe(0);
  expect(f.state.vaultWrites).toBe(0);
});
it("captures the release, inputs, effect methods and store methods before awaiting", async () => {
  const f = fixture(),
    input = structuredClone(record),
    token = { ...credential };
  f.state.onResponse = async () => {
    input.intent.groupName = "changed";
    token.managementToken = "changed";
    f.build.functions.sources.images = "changed source";
    f.build.functions.manifest.functions[0]!.sha256 = "d".repeat(64);
    f.build.migrations.sources[Object.keys(f.build.migrations.sources)[0]!] =
      "changed SQL";
    f.effects.fetch = async () => {
      throw new Error("replaced transport");
    };
    f.effects.randomUUID = () => "bad";
    f.effects.now = () => Number.NaN;
    f.store.read = async () => {
      throw new Error("replaced store");
    };
    f.store.recover = async () => {
      throw new Error("replaced store");
    };
    f.store.observe = async () => {
      throw new Error("replaced store");
    };
  };
  expect(
    (await f.initialize.initialize(input, token, signal())).connection.name,
  ).toBe(record.intent.groupName);
  expect(
    f.calls
      .filter((call) => call.url.startsWith("https://api.supabase.com/"))
      .every(
        (call) =>
          new Headers(call.init.headers).get("Authorization") ===
          "Bearer " + credential.managementToken,
      ),
  ).toBe(true);
});
it("rejects a different creation build before any I/O", async () => {
  const f = fixture();
  await expect(
    f.initialize.initialize(
      { ...record, intent: { ...record.intent, buildId: "d".repeat(64) } },
      credential,
      signal(),
    ),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.calls).toHaveLength(0);
});
it("rejects changed source bytes during construction before any I/O", () => {
  const f = fixture();
  f.build.functions.sources.images = "altered source";
  expect(() => f.renew()).toThrow();
  expect(f.calls).toHaveLength(0);
});
it.each(["uuid", "clock"])(
  "an invalid %s cannot create a deployment journal",
  async (kind) => {
    const f = fixture();
    if (kind === "uuid") f.state.nonceOverride = "bad";
    else f.state.now = Number.NaN;
    await expect(f.run()).rejects.toThrow(
      kind === "uuid" ? "invalid_input" : "retry_later",
    );
    expect(f.state.prepared).toBe(0);
    expect(f.state.uploads.size).toBe(0);
  },
);
it("serializes one owned initialization while separate calls remain explicitly retryable", async () => {
  const f = fixture();
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>((resolve) => {
      release = resolve;
    }),
    ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
  f.state.onResponse = async (event) => {
    if (event === "origin-read") {
      f.state.onResponse = async () => {};
      entered();
      await gate;
    }
  };
  const first = f.run();
  await ready;
  const before = f.calls.length;
  await expect(f.run()).rejects.toThrow("retry_later");
  expect(f.calls).toHaveLength(before);
  release();
  expect((await first).functions).toHaveLength(10);
  expect((await f.run()).functions).toHaveLength(10);
});
it("pre-cancelled input performs no work and releases the initializer for another caller", async () => {
  const f = fixture(),
    caller = new AbortController();
  caller.abort();
  await expect(f.run(caller.signal)).rejects.toThrow("cancelled");
  expect(f.calls).toHaveLength(0);
  expect((await f.run()).functions).toHaveLength(10);
});
it.each(["caller", "owner", "store"] as const)(
  "%s retirement during upload prevents publication and successful delivery",
  async (kind) => {
    const f = fixture(),
      caller = new AbortController();
    f.state.onResponse = async (event) => {
      if (event === "upload:images")
        (kind === "caller"
          ? caller
          : kind === "owner"
            ? f.owner
            : f.localOwner
        ).abort();
    };
    await expect(f.run(caller.signal)).rejects.toThrow("cancelled");
    expect(f.state.publications).toBe(0);
    expect(f.state.runtimeProbes).toBe(0);
    expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
  },
);
it("retirement during final key transport cleanup suppresses the initialized connection", async () => {
  const f = fixture();
  f.state.onResponse = async (event, init) => {
    if (
      event === "keys" &&
      f.events.filter((value) => value === "keys").length === 4
    )
      init.signal!.addEventListener(
        "abort",
        () => queueMicrotask(() => f.owner.abort()),
        { once: true },
      );
  };
  await expect(f.run()).rejects.toThrow("cancelled");
  expect(f.state.runtimeProbes).toBe(10);
});
it.each(["network", "store"])(
  "a stalled %s stage has a bounded deadline and retires every owned request",
  async (kind) => {
    const f = fixture({ timeoutMs: 30 });
    if (kind === "network")
      f.state.onResponse = async () => new Promise<void>(() => {});
    else
      f.state.onStore = async (operation) => {
        if (operation === "read") await new Promise<void>(() => {});
      };
    await expect(f.run()).rejects.toThrow("retry_later");
    expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
    expect(f.state.uploads.size).toBe(0);
  },
);
it("private storage errors are sanitized without erasing the original", async () => {
  const f = fixture();
  f.state.failRead = true;
  await expect(f.run()).rejects.toThrow(/^retry_later$/);
  expect(f.state.claimed).toBe(true);
  expect(f.state.prepared).toBe(0);
});
it("a failed publication does not automatically publish again and can reconcile the original later", async () => {
  const f = fixture();
  f.state.applyPublication = false;
  await expect(f.run()).rejects.toThrow("recovery_required");
  expect(f.state.publications).toBe(1);
  expect(f.state.vaultWrites).toBe(0);
  f.state.functions = functionRows();
  expect((await f.run()).functions).toHaveLength(10);
  expect(f.state.publications).toBe(1);
});
it("unsafe Vault logging stops before a secret-bearing configure request or runtime probes", async () => {
  const f = fixture();
  f.state.loggingSafe = false;
  await expect(f.run()).rejects.toThrow("capability_unavailable");
  expect(f.state.publications).toBe(1);
  expect(f.state.vaultWrites).toBe(0);
  expect(f.state.runtimeProbes).toBe(0);
  expect(
    f.calls.some((call) => String(call.init.body).includes(secretKey)),
  ).toBe(false);
});
it("a mismatched runtime cannot return a connection and later recovery does not re-upload", async () => {
  const f = fixture();
  f.state.fingerprint = "d".repeat(64);
  await expect(f.run()).rejects.toThrow("recovery_required");
  expect(f.state.releaseWrites).toBe(0);
  f.state.fingerprint = fingerprint;
  expect((await f.run()).functions).toHaveLength(10);
  expect([...f.state.uploads.values()]).toEqual(Array(10).fill(1));
  expect(f.state.publications).toBe(1);
});
it.each(["auth", "realtime", "public key", "origin"])(
  "changed %s during runtime verification cannot return an initialized connection",
  async (kind) => {
    const f = fixture();
    f.state.onResponse = async (event) => {
      if (event !== "runtime") return;
      if (kind === "auth" || kind === "realtime")
        f.state.settings[kind] = false;
      else if (kind === "public key")
        f.state.publicKey = "sb_publishable_" + "r".repeat(32);
      else f.state.original.originId = uuid(999);
    };
    await expect(f.run()).rejects.toThrow(
      kind === "origin" ? "duplicate_request_mismatch" : "recovery_required",
    );
    expect(f.state.publications).toBe(1);
    expect(f.state.releaseWrites).toBe(0);
  },
);

it.each([false, true])(
  "a competing local candidate with dispatched=%s preserves the established recovery policy",
  async (dispatched) => {
    const f = fixture();
    const original = await f.run();
    const candidate = prepareProvisioningFunctionStage({
      ...original.stage.intent,
      deploymentId: uuid(999),
    });
    f.state.local = dispatched
      ? markProvisioningFunctionStageDispatched(candidate, "images")
      : candidate;
    if (dispatched)
      await expect(f.run()).rejects.toThrow("duplicate_request_mismatch");
    else {
      expect((await f.run()).stage).toEqual(original.stage);
      expect(f.state.local).toEqual(original.stage);
    }
    expect(f.state.prepared).toBe(1);
    expect(f.state.publications).toBe(1);
    expect([...f.state.uploads.values()]).toEqual(Array(10).fill(1));
  },
);
it.each(["claim", "receipt"] as const)(
  "lost remote upload %s acknowledgment preserves the existing single-dispatch boundary",
  async (point) => {
    const f = fixture();
    f.state.onResponse = async (event) => {
      const entry = f.state.remote?.stages.images;
      if (
        event === "stage-write" &&
        entry?.dispatched &&
        (point === "claim" ? entry.receipt === null : entry.receipt !== null)
      ) {
        f.state.onResponse = async () => {};
        throw new Error("lost stage acknowledgment");
      }
    };
    await expect(f.run()).rejects.toThrow("retry_later");
    if (point === "claim") {
      await expect(f.run()).rejects.toThrow("recovery_required");
      expect(f.state.uploads.size).toBe(0);
      expect(f.state.publications).toBe(0);
    } else {
      expect((await f.run()).functions).toHaveLength(10);
      expect([...f.state.uploads.values()]).toEqual(Array(10).fill(1));
      expect(f.state.publications).toBe(1);
    }
    expect(f.state.prepared).toBe(1);
  },
);

const writeEvents = (events: string[]) =>
  events.filter((event) => event.endsWith("-write") || event === "publish");
it("diagnoses the initial migration through the composed coordinator with reads only", async () => {
  const f = fixture();
  f.state.claimed = true;
  expect(
    await f.initialize.diagnoseMigrations(record, credential, signal()),
  ).toEqual({ reason: "pending", step: "retry" });
  f.state.applicationData = true;
  expect(
    await f.initialize.diagnoseMigrations(record, credential, signal()),
  ).toEqual({ reason: "existing-data", step: "choose-another-project" });
  expect(writeEvents(f.events)).toEqual([]);
  expect(f.events).not.toContain("ledger");
  f.state.applicationData = false;
  await f.run();
  const before = f.events.length;
  expect(
    await f.initialize.diagnoseMigrations(record, credential, signal()),
  ).toEqual({ reason: "current", step: "continue" });
  expect(f.events.slice(before)).toContain("ledger");
  expect(writeEvents(f.events.slice(before))).toEqual([]);
  expect(f.calls.every((call) => call.init.signal!.aborted)).toBe(true);
});
it.each([
  [
    { ...record, intent: { ...record.intent, buildId: "b".repeat(64) } },
    credential,
    "duplicate_request_mismatch",
  ],
  [{ ...record, format: 2 }, credential, "invalid_input"],
  [record, { managementToken: "not-a-management-token" }, "invalid_input"],
] as const)(
  "refuses another build's record or malformed input before any request %#",
  async (input, token, code) => {
    const f = fixture();
    await expect(
      f.initialize.diagnoseMigrations(input, token, signal()),
    ).rejects.toThrow(code);
    expect(f.calls).toHaveLength(0);
  },
);
it("shares the one-operation guard with initialization in both directions and releases it", async () => {
  const f = fixture();
  f.state.claimed = true;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  f.state.onResponse = async (event) => {
    if (event === "probe") await held;
  };
  const diagnosis = f.initialize.diagnoseMigrations(
    record,
    credential,
    signal(),
  );
  await expect(f.run()).rejects.toThrow(/^retry_later$/);
  release();
  expect((await diagnosis).step).toBe("retry");
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => (resume = resolve));
  f.state.onResponse = async (event) => {
    if (event === "origin-read") await paused;
  };
  const initialization = f.run();
  await expect(
    f.initialize.diagnoseMigrations(record, credential, signal()),
  ).rejects.toThrow(/^retry_later$/);
  resume();
  f.state.onResponse = async () => {};
  expect((await initialization).functions).toHaveLength(10);
  f.state.onResponse = async (event) => {
    if (event === "probe") throw new Error("private upstream outcome");
  };
  await expect(
    f.initialize.diagnoseMigrations(record, credential, signal()),
  ).rejects.toThrow(/^retry_later$/);
  f.state.onResponse = async () => {};
  expect(
    (await f.initialize.diagnoseMigrations(record, credential, signal())).step,
  ).toBe("continue");
});
it.each(["before", "during"] as const)(
  "ends a diagnosis cancelled %s its reads",
  async (when) => {
    const f = fixture(),
      caller = new AbortController();
    f.state.claimed = true;
    if (when === "before") caller.abort();
    else
      f.state.onResponse = async (event) => {
        if (event === "probe") caller.abort();
      };
    await expect(
      f.initialize.diagnoseMigrations(record, credential, caller.signal),
    ).rejects.toThrow("cancelled");
    if (when === "before") expect(f.calls).toHaveLength(0);
    expect(writeEvents(f.events)).toEqual([]);
    expect(
      (await f.initialize.diagnoseMigrations(record, credential, signal()))
        .step,
    ).toBe("retry");
  },
);
it("ends a diagnosis when the initializer's owner ends", async () => {
  const f = fixture();
  f.owner.abort();
  await expect(
    f.initialize.diagnoseMigrations(record, credential, signal()),
  ).rejects.toThrow("cancelled");
  expect(f.calls).toHaveLength(0);
});

it("is constructed from a verified release, refuses a record naming another build and diagnoses one naming its own", async () => {
  const f = fixture(),
    hash = (text: string) => createHash("sha256").update(text).digest("hex"),
    // The fixture's own function set is not sealed, so the release seals synthetic sources.
    sealed = createHostedFunctionRuntimeBuild(
      Object.fromEntries(
        hostedFunctionCatalog.map(({ service }) => [
          service,
          `const fingerprint = "${hostedFunctionRuntimePlaceholder}";\nexport const service = "${service}";\n`,
        ]),
      ),
      hash,
    ),
    release = createProvisioningRelease(
      {
        migrations: f.build.migrations,
        functions: { runtime: sealed.binding, sources: sealed.sources },
      },
      hash,
    );
  expect(release.buildId).not.toBe(record.intent.buildId);
  const initializer = createProvisioningInitializer(
    release,
    {},
    f.effects,
    f.store,
    f.owner.signal,
  );
  await expect(
    initializer.initialize(record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  await expect(
    initializer.diagnoseMigrations(record, credential, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.calls).toHaveLength(0);
  // A record and claimed origin naming the release's build pass the same guard and are diagnosed.
  const own = {
    ...record,
    intent: { ...record.intent, buildId: release.buildId },
  };
  f.state.original = { ...f.state.original, intent: own.intent };
  f.state.claimed = true;
  expect(
    (await initializer.diagnoseMigrations(own, credential, signal())).step,
  ).toBe("retry");
  expect(f.calls.length).toBeGreaterThan(0);
});
