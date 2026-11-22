import { expect, it } from "vitest";
import {
  ownerSetupFixture as fixture,
  record,
  credential,
  firstOwnerIntent,
  password,
  secretKey,
  instanceId,
  signal,
} from "./provisioning-owner-setup-fixture.js";
it("composes current initialization, deliberate Auth ownership and a public sign-in-required handoff", async () => {
  const f = fixture(),
    result = await f.provision();
  expect(result).toMatchObject({
    format: 1,
    state: "sign-in-required",
    requestId: firstOwnerIntent().requestId,
    instanceId,
    userId: f.ownerState.owner!.userId,
    email: firstOwnerIntent().email,
    passwordOutcome: "accepted",
  });
  expect(result.connection.projectReference).toBe(record.project.reference);
  expect(f.ownerState.creates).toBe(1);
  expect(f.ownerState.grants).toBe(1);
  expect(f.ownerState.passwords).toEqual([password]);
  expect(f.state.runtimeProbes).toBe(10);
  for (const secret of [password, secretKey, credential.managementToken])
    expect(JSON.stringify(result)).not.toContain(secret);
  expect(
    [...f.calls, ...f.ownerCalls].every((call) => call.init.signal!.aborted),
  ).toBe(true);
});
it("explicitly completes a selected archived account without creating an Auth account or changing a password", async () => {
  const f = fixture(),
    selected = f.selectPrior(),
    result = await selected.complete();
  expect(result).toMatchObject({
    state: "sign-in-required",
    requestId: selected.selected.owner.intent.requestId,
    userId: selected.selected.owner.userId,
    passwordOutcome: "unchanged",
  });
  expect(f.ownerState.creates).toBe(0);
  expect(f.ownerState.passwords).toEqual([]);
  expect(f.ownerState.grants).toBe(1);
  expect(
    f.ownerState.archives.get(selected.selected.owner.intent.requestId),
  ).toEqual(selected.selected);
  expect(
    f.ownerState.archives.get(selected.previous.intent.requestId)!.owner,
  ).toEqual(selected.previous);
});
it("replays the selected completed owner without creating an account, changing a password or granting again", async () => {
  const f = fixture(),
    first = await f.provision(),
    second = await f.provision("Different submitted password");
  expect(second).toEqual({ ...first, passwordOutcome: "unchanged" });
  expect(f.ownerState.creates).toBe(1);
  expect(f.ownerState.grants).toBe(1);
  expect(f.ownerState.passwords).toEqual([password]);
  expect(f.state.publications).toBe(1);
  expect([...f.state.uploads.values()]).toEqual(Array(10).fill(1));
});
it("a lost Auth creation reply is reconciled to the reserved identity with an uncertain password outcome", async () => {
  const f = fixture();
  f.ownerState.onResponse = async (event) => {
    if (event === "auth-create") throw new Error("private provider failure");
  };
  expect((await f.provision()).passwordOutcome).toBe("uncertain");
  expect((await f.provision()).passwordOutcome).toBe("unchanged");
  expect(f.ownerState.creates).toBe(1);
  expect(f.ownerState.grants).toBe(1);
});
it("a committed claim with a lost acknowledgment never permits another account creation on resume", async () => {
  const f = fixture();
  f.ownerState.onResponse = async (event) => {
    if (event === "owner-claim") throw new Error("lost claim reply");
  };
  await expect(f.provision()).rejects.toThrow("retry_later");
  f.ownerState.onResponse = async () => {};
  await expect(f.provision()).rejects.toThrow("recovery_required");
  expect(f.ownerState.owner!.dispatched).toBe(true);
  expect(f.ownerState.creates).toBe(0);
  expect(f.ownerState.grants).toBe(0);
});
it("an uncertain absent Auth account cannot be adopted or created again", async () => {
  const f = fixture();
  f.ownerState.applyAuth = false;
  await expect(f.provision()).rejects.toThrow("recovery_required");
  await expect(f.provision()).rejects.toThrow("recovery_required");
  expect(f.ownerState.creates).toBe(1);
  expect(f.ownerState.grants).toBe(0);
});
it("lost finalization acknowledgment preserves completion and replays without another grant", async () => {
  const f = fixture();
  f.ownerState.onResponse = async (event) => {
    if (event === "owner-finalize") {
      f.ownerState.onResponse = async () => {};
      throw new Error("lost completion");
    }
  };
  await expect(f.provision()).rejects.toThrow("retry_later");
  expect(f.ownerState.owner!.provisionedAt).not.toBeNull();
  expect((await f.provision()).passwordOutcome).toBe("unchanged");
  expect(f.ownerState.creates).toBe(1);
  expect(f.ownerState.grants).toBe(1);
});
it("an unconfirmed finalization reply cannot become a sign-in handoff", async () => {
  const f = fixture();
  f.ownerState.finalReply = [{ owner: null }];
  await expect(f.provision()).rejects.toThrow("recovery_required");
  expect(f.ownerState.owner!.provisionedAt).not.toBeNull();
  f.ownerState.finalReply = undefined;
  expect((await f.provision()).passwordOutcome).toBe("unchanged");
  expect(f.ownerState.grants).toBe(1);
});
it("lost archived-completion acknowledgment retains both archives and replays the same identity", async () => {
  const f = fixture(),
    selected = f.selectPrior();
  f.ownerState.onResponse = async (event) => {
    if (event === "owner-select") {
      f.ownerState.onResponse = async () => {};
      throw new Error("lost selection");
    }
  };
  await expect(selected.complete()).rejects.toThrow("retry_later");
  expect((await selected.complete()).userId).toBe(
    selected.selected.owner.userId,
  );
  expect(f.ownerState.grants).toBe(1);
  expect(f.ownerState.archives.size).toBe(2);
  expect(f.ownerState.creates).toBe(0);
});
it.each(["missing", "changed"])(
  "a %s selected archive cannot be replaced by client history",
  async (kind) => {
    const f = fixture(),
      selected = f.selectPrior();
    if (kind === "missing") f.ownerState.archives.clear();
    else
      f.ownerState.archives.set(selected.selected.owner.intent.requestId, {
        ...selected.selected,
        retiredAt: "2026-11-17T12:00:04.000Z",
      });
    await expect(selected.complete()).rejects.toThrow(
      kind === "missing" ? "recovery_required" : "duplicate_request_mismatch",
    );
    expect(f.ownerState.selections).toBe(0);
    expect(f.ownerState.grants).toBe(0);
    expect(f.ownerState.creates).toBe(0);
  },
);
it("captures selected intent, project, credentials and effects before initialization awaits", async () => {
  const f = fixture(),
    input = structuredClone(record),
    intent = { ...firstOwnerIntent() },
    token = { ...credential };
  f.state.onResponse = async () => {
    input.intent.groupName = "changed";
    intent.email = "changed@example.invalid";
    token.managementToken = "changed";
    f.effects.fetch = async () => {
      throw new Error("replaced transport");
    };
  };
  const result = await f.setup.provision(
    input,
    intent,
    token,
    password,
    signal(),
  );
  expect(result.email).toBe(firstOwnerIntent().email);
  expect(result.connection.name).toBe(record.intent.groupName);
  expect(
    [...f.calls, ...f.ownerCalls]
      .filter((call) => call.url.startsWith("https://api.supabase.com/"))
      .every(
        (call) =>
          new Headers(call.init.headers).get("authorization") ===
          "Bearer " + credential.managementToken,
      ),
  ).toBe(true);
});
it("rejects a mismatched deliberate choice and invalid password before initialization effects", () => {
  const f = fixture();
  expect(() =>
    f.setup.provision(
      record,
      {
        ...firstOwnerIntent(),
        setup: { ...record.intent, groupName: "different" },
      },
      credential,
      password,
      signal(),
    ),
  ).toThrow("duplicate_request_mismatch");
  expect(() => f.provision("")).toThrow("invalid_input");
  expect(f.calls).toHaveLength(0);
  expect(f.ownerCalls).toHaveLength(0);
});
it("a different actual origin cannot reach owner creation despite an internally valid choice", async () => {
  const f = fixture(),
    intent = {
      ...firstOwnerIntent(),
      originId: "00000000-0000-4000-8000-000000000099",
    };
  await expect(
    f.setup.provision(record, intent, credential, password, signal()),
  ).rejects.toThrow("duplicate_request_mismatch");
  expect(f.ownerCalls).toHaveLength(0);
  expect(f.ownerState.creates).toBe(0);
});
it("missing new-owner password preserves its reservation without claiming or creating Auth", async () => {
  const f = fixture();
  await expect(
    f.setup.provision(
      record,
      firstOwnerIntent(),
      credential,
      undefined,
      signal(),
    ),
  ).rejects.toThrow("invalid_input");
  expect(f.ownerState.prepares).toBe(1);
  expect(f.ownerState.claims).toBe(0);
  expect(f.ownerState.creates).toBe(0);
});
it("failed runtime initialization cannot start owner provisioning", async () => {
  const f = fixture();
  f.state.fingerprint = "d".repeat(64);
  await expect(f.provision()).rejects.toThrow("recovery_required");
  expect(f.ownerCalls).toHaveLength(0);
});
it("refuses concurrent choices for the same owned setup while owner work is pending", async () => {
  const f = fixture();
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>((resolve) => {
      entered = resolve;
    }),
    gate = new Promise<void>((resolve) => {
      release = resolve;
    });
  f.ownerState.onResponse = async (event) => {
    if (event === "auth-read") {
      f.ownerState.onResponse = async () => {};
      entered();
      await gate;
    }
  };
  const first = f.provision();
  await ready;
  const before = f.calls.length + f.ownerCalls.length;
  await expect(f.provision()).rejects.toThrow("retry_later");
  expect(f.calls.length + f.ownerCalls.length).toBe(before);
  release();
  expect((await first).state).toBe("sign-in-required");
});
it("pre-cancelled work does not initialize or reserve an owner", async () => {
  const f = fixture(),
    caller = new AbortController();
  caller.abort();
  await expect(f.provision(password, caller.signal)).rejects.toThrow(
    "cancelled",
  );
  expect(f.calls).toHaveLength(0);
  expect(f.ownerCalls).toHaveLength(0);
});
it.each(["caller", "owner", "store"] as const)(
  "%s retirement after Auth creation suppresses finalization and the handoff",
  async (kind) => {
    const f = fixture(),
      caller = new AbortController();
    f.ownerState.onResponse = async (event) => {
      if (event === "auth-create")
        (kind === "caller"
          ? caller
          : kind === "owner"
            ? f.owner
            : f.localOwner
        ).abort();
    };
    await expect(f.provision(password, caller.signal)).rejects.toThrow(
      "cancelled",
    );
    expect(f.ownerState.creates).toBe(1);
    expect(f.ownerState.finalizes).toBe(0);
    expect(
      [...f.calls, ...f.ownerCalls].every((call) => call.init.signal!.aborted),
    ).toBe(true);
  },
);
it("final cleanup retirement cannot deliver a completed sign-in handoff", async () => {
  const f = fixture();
  f.state.onResponse = async (event, init) => {
    if (event === "keys" && f.ownerState.owner?.provisionedAt)
      init.signal!.addEventListener(
        "abort",
        () => queueMicrotask(() => f.owner.abort()),
        { once: true },
      );
  };
  await expect(f.provision()).rejects.toThrow("cancelled");
  expect(f.ownerState.grants).toBe(1);
});
it.each(["key", "origin"])(
  "a changed final %s prevents delivery while preserving the completed owner",
  async (kind) => {
    const f = fixture();
    f.ownerState.onResponse = async (event) => {
      if (event !== "owner-finalize") return;
      if (kind === "key")
        f.state.publicKey = "sb_publishable_" + "r".repeat(32);
      else f.state.original.originId = "00000000-0000-4000-8000-000000000099";
    };
    await expect(f.provision()).rejects.toThrow(
      kind === "key" ? "recovery_required" : "duplicate_request_mismatch",
    );
    expect(f.ownerState.owner!.provisionedAt).not.toBeNull();
    expect(f.ownerState.grants).toBe(1);
  },
);
it("stalled owner reads expire and retire the completed initialization's operation scope", async () => {
  const f = fixture({ timeoutMs: 30 });
  f.ownerState.onResponse = async () => new Promise<void>(() => {});
  await expect(f.provision()).rejects.toThrow("retry_later");
  expect(f.ownerState.creates).toBe(0);
  expect(
    [...f.calls, ...f.ownerCalls].every((call) => call.init.signal!.aborted),
  ).toBe(true);
});
