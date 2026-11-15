import { expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { instanceInvitationCommandSchema } from "@essential-budget/core";
import { createInstanceInvitationSession } from "../src/instance-invitation-session.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  invitationSessionFixture,
  invitationStateId as id,
  invitationStateIssue as issue,
  invitationStateRevoke as revoke,
  invitationStateToken as token,
  invitationStateMaterial as material,
} from "./instance-invitation-session-fixture.js";

const now = "2026-11-16T00:00:00.000Z";
it("persists digest intent before one issue and exposes raw material only through explicit current copying", async () => {
  const f = invitationSessionFixture();
  try {
    await f.owner.refresh();
    f.setReply(async (call) => {
      if (call.operation === "instance-invitation.mutate")
        expect(f.originalJournal.read()).toEqual([issue]);
      return f.original(call);
    });
    const operation = f.owner.issue(issue.requestId);
    expect(f.owner.issue(issue.requestId)).toBe(operation);
    const receipt = await operation;
    expect(receipt).toMatchObject({
      command: issue.command,
      requestId: issue.requestId,
      invitationId: id(900),
      scopeRevision: 18,
    });
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(f.journal.read()).toEqual([]);
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "ready",
      busy: false,
      pending: [],
      recoveryError: false,
      outcomes: [
        { command: issue.command, requestId: issue.requestId, hasToken: true },
      ],
    });
    const visible = JSON.stringify(f.owner.getSnapshot());
    expect(visible).not.toContain(token);
    expect(visible).not.toContain(material.tokenDigest);
    expect(f.owner.linkMaterial(issue.requestId, now)).toEqual({
      invitationId: id(900),
      token,
    });
    expect(await f.owner.issue(issue.requestId)).toEqual(receipt);
    expect(f.generate).toHaveBeenCalledTimes(1);
    f.owner.close();
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "idle",
      invitations: null,
    });
    await f.owner.refresh();
    expect(() => f.owner.linkMaterial(issue.requestId, now)).toThrow(
      expect.objectContaining({ code: "not_found" }),
    );
  } finally {
    f.cleanup();
  }
});
it("retries a lost receipt with the same transient material and original command", async () => {
  const f = invitationSessionFixture();
  let lost = true;
  try {
    await f.owner.refresh();
    f.setReply(async (call) => {
      const value = await f.original(call);
      if (call.operation === "instance-invitation.mutate" && lost) {
        lost = false;
        throw new Error("Synthetic lost receipt");
      }
      return value;
    });
    await expect(f.owner.issue(issue.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
      requestId: issue.requestId,
    });
    expect(f.journal.read()).toEqual([issue]);
    expect(f.owner.getSnapshot().pending[0]?.status).toBe("uncertain");
    const receipt = await f.owner.retry(issue.requestId);
    expect(receipt.invitationId).toBe(id(900));
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(f.receipts.size).toBe(1);
    expect(
      f.transport.execute.mock.calls
        .filter(([call]) => call.operation === "instance-invitation.mutate")
        .map(([call]) => call.request),
    ).toEqual([issue, issue]);
    expect(f.owner.linkMaterial(issue.requestId, now).token).toBe(token);
  } finally {
    f.cleanup();
  }
});
it("recovers a reloaded original without generating a replacement token", async () => {
  const f = invitationSessionFixture([issue]);
  try {
    const original = f.commit(issue);
    expect(f.owner.getSnapshot().pending).toMatchObject([
      { requestId: issue.requestId, status: "uncertain" },
    ]);
    await expect(f.owner.issue(issue.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(await f.owner.retry(issue.requestId)).toEqual(original);
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.owner.getSnapshot().outcomes[0]?.hasToken).toBe(false);
    expect(() => f.owner.linkMaterial(issue.requestId, now)).toThrow(
      expect.objectContaining({ code: "not_found" }),
    );
  } finally {
    f.cleanup();
  }
});
it.each(["issue", "revoke"] as const)(
  "rechecks late journal %s intent before preparing a duplicate",
  async (kind) => {
    const command = kind === "issue" ? issue : revoke,
      f = invitationSessionFixture();
    try {
      await f.owner.refresh();
      f.originalJournal.put(command);
      await expect(
        kind === "issue"
          ? f.owner.issue(command.requestId)
          : f.owner.revoke(command),
      ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
      expect(f.generate).not.toHaveBeenCalled();
      expect(f.put).not.toHaveBeenCalled();
      expect(f.owner.getSnapshot().pending).toMatchObject([
        { requestId: command.requestId, status: "uncertain" },
      ]);
      expect(f.originalJournal.read()).toEqual([command]);
      expect(
        f.transport.execute.mock.calls.filter(
          ([call]) => call.operation === "instance-invitation.mutate",
        ),
      ).toHaveLength(0);
      await f.owner.retry(command.requestId);
      expect(f.generate).not.toHaveBeenCalled();
    } finally {
      f.cleanup();
    }
  },
);
it.each(["generator", "journal"] as const)(
  "refuses preparation after a reentrant %s close",
  async (port) => {
    const f = invitationSessionFixture();
    try {
      await f.owner.refresh();
      if (port === "generator")
        f.generate.mockImplementationOnce(() => {
          f.owner.close();
          return material;
        });
      else
        f.put.mockImplementationOnce((command) => {
          f.originalJournal.put(command);
          f.owner.close();
        });
      await expect(f.owner.issue(issue.requestId)).rejects.toMatchObject({
        code: "cancelled",
      });
      expect(
        f.transport.execute.mock.calls.filter(
          ([call]) => call.operation === "instance-invitation.mutate",
        ),
      ).toHaveLength(0);
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "idle",
        busy: false,
        invitations: null,
      });
      expect(f.originalJournal.read()).toEqual(
        port === "journal" ? [issue] : [],
      );
    } finally {
      f.cleanup();
    }
  },
);
it.each([false, true])(
  "preserves prepared intent and clears busy after storage failure (persisted=%s)",
  async (persisted) => {
    const f = invitationSessionFixture();
    try {
      await f.owner.refresh();
      f.put.mockImplementationOnce((command) => {
        if (persisted) f.originalJournal.put(command);
        throw new Error("Synthetic private storage diagnostic");
      });
      await expect(f.owner.issue(issue.requestId)).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot()).toMatchObject({
        busy: false,
        recoveryError: true,
        pending: [{ requestId: issue.requestId, status: "prepared" }],
      });
      expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
        "private storage diagnostic",
      );
      expect(
        f.transport.execute.mock.calls.filter(
          ([call]) => call.operation === "instance-invitation.mutate",
        ),
      ).toHaveLength(0);
      await f.owner.retry(issue.requestId);
      expect(f.generate).toHaveBeenCalledTimes(1);
      expect(f.owner.linkMaterial(issue.requestId, now).token).toBe(token);
    } finally {
      f.cleanup();
    }
  },
);
it("reserves preparation before a reentrant duplicate generator action", async () => {
  const f = invitationSessionFixture();
  let nested: Promise<unknown> | undefined;
  try {
    await f.owner.refresh();
    f.generate.mockImplementationOnce(() => {
      nested = f.owner.issue(issue.requestId).catch((error: unknown) => error);
      return material;
    });
    await f.owner.issue(issue.requestId);
    expect(await nested).toMatchObject({ code: "retry_later" });
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(f.receipts.size).toBe(1);
  } finally {
    f.cleanup();
  }
});
it("captures context, parent and all command effect methods", async () => {
  const f = invitationSessionFixture(),
    parent = new AbortController(),
    refused = vi.fn(() => {
      throw new Error("Replaced private effect");
    });
  try {
    f.input.context.userId = id(2);
    f.input.context.instanceId = id(4);
    f.input.lifetime = parent.signal;
    f.input.data.readInstanceInvitations = refused;
    f.input.data.mutateInstanceInvitation = refused;
    f.input.tokens.generate = refused;
    f.journal.read = refused;
    f.journal.put = refused;
    f.journal.remove = refused;
    parent.abort();
    await f.owner.refresh();
    const receipt = await f.owner.issue(issue.requestId);
    expect(receipt).toMatchObject({ actorId: id(1), instanceId: id(3) });
    expect(refused).not.toHaveBeenCalled();
    f.lifetime.abort();
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "closed",
      outcomes: [],
      pending: [],
    });
  } finally {
    f.cleanup();
  }
});
it("revokes only an observed exact pending version and keeps historical success", async () => {
  const f = invitationSessionFixture();
  try {
    await f.owner.refresh();
    await expect(
      f.owner.revoke({ ...revoke, expectedVersion: 2 }),
    ).rejects.toMatchObject({ code: "version_conflict" });
    await expect(
      f.owner.revoke({ ...revoke, invitationId: id(999) }),
    ).rejects.toMatchObject({ code: "denied" });
    const receipt = await f.owner.revoke(revoke);
    expect(receipt).toMatchObject({
      invitationId: id(501),
      invitationVersion: 2,
    });
    expect(
      f.owner.getSnapshot().invitations?.items[0]?.revokedAt,
    ).not.toBeNull();
    expect(await f.owner.revoke(revoke)).toEqual(receipt);
    expect(f.generate).not.toHaveBeenCalled();
    await expect(
      f.owner.revoke({ ...revoke, requestId: id(3102) }),
    ).rejects.toMatchObject({ code: "denied" });
  } finally {
    f.cleanup();
  }
});
it("does not expose a revoked, expired or missing issued link as usable", async () => {
  const f = invitationSessionFixture();
  try {
    await f.owner.refresh();
    const receipt = await f.owner.issue(issue.requestId);
    expect(() =>
      f.owner.linkMaterial(issue.requestId, "2027-01-01T00:00:00.000Z"),
    ).toThrow(expect.objectContaining({ code: "denied" }));
    f.commit({
      command: "instance-invitation.revoke",
      requestId: id(3200),
      invitationId: receipt.invitationId,
      expectedVersion: 1,
    });
    await f.owner.refresh();
    expect(() => f.owner.linkMaterial(issue.requestId, now)).toThrow(
      expect.objectContaining({ code: "denied" }),
    );
    f.setPage({ ...f.getPage(), items: [], totalCount: 0 });
    await f.owner.refresh();
    expect(() => f.owner.linkMaterial(issue.requestId, now)).toThrow(
      expect.objectContaining({ code: "denied" }),
    );
  } finally {
    f.cleanup();
  }
});
it("retains known success if journal cleanup fails and cleans it only on explicit recovery", async () => {
  const f = invitationSessionFixture();
  try {
    await f.owner.refresh();
    f.remove.mockImplementationOnce(() => {
      throw new Error("Synthetic cleanup failure");
    });
    const receipt = await f.owner.issue(issue.requestId);
    expect(f.owner.getSnapshot()).toMatchObject({
      recoveryError: true,
      pending: [],
      outcomes: [{ receipt }],
    });
    expect(f.originalJournal.read()).toEqual([issue]);
    expect(await f.owner.retry(issue.requestId)).toEqual(receipt);
    f.owner.recover();
    expect(f.originalJournal.read()).toEqual([]);
    expect(f.owner.getSnapshot().recoveryError).toBe(false);
    expect(f.receipts.size).toBe(1);
  } finally {
    f.cleanup();
  }
});
it.each(["close", "parent", "dispose"] as const)(
  "preserves original intent and rejects a late mutation after %s",
  async (kind) => {
    const f = invitationSessionFixture(),
      held = deferredAuth<unknown>();
    try {
      await f.owner.refresh();
      f.setReply(async (call) =>
        call.operation === "instance-invitation.mutate"
          ? held.promise
          : f.original(call),
      );
      const outcome = expect(
        f.owner.issue(issue.requestId),
      ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
      await vi.waitFor(() =>
        expect(
          f.transport.execute.mock.calls.some(
            ([call]) => call.operation === "instance-invitation.mutate",
          ),
        ).toBe(true),
      );
      if (kind === "close") f.owner.close();
      else if (kind === "parent") f.lifetime.abort();
      else f.owner.dispose();
      await outcome;
      expect(f.originalJournal.read()).toEqual([issue]);
      const current = f.owner.getSnapshot();
      held.resolve(f.commit(issue));
      await Promise.resolve();
      expect(f.owner.getSnapshot()).toBe(current);
      expect(JSON.stringify(current)).not.toContain(token);
    } finally {
      f.cleanup();
    }
  },
);
it("refuses local and already-retired construction before recovery IO", () => {
  const f = invitationSessionFixture([], true);
  try {
    expect(f.read).not.toHaveBeenCalled();
    expect(f.owner.getSnapshot().status).toBe("closed");
    expect(() =>
      createInstanceInvitationSession({
        ...f.input,
        context: { ...f.context, mode: "local" },
      }),
    ).toThrow(expect.objectContaining({ code: "capability_unavailable" }));
  } finally {
    f.cleanup();
  }
});
it.each([
  null,
  {},
  { ...material, tokenDigest: "00".repeat(32) },
  { ...material, extra: true },
])(
  "refuses malformed or inconsistent generated material before persistence %#",
  async (value) => {
    const f = invitationSessionFixture();
    try {
      await f.owner.refresh();
      f.generate.mockReturnValueOnce(value);
      await expect(f.owner.issue(issue.requestId)).rejects.toMatchObject({
        code: "capability_unavailable",
      });
      expect(f.put).not.toHaveBeenCalled();
      expect(f.owner.getSnapshot().pending).toEqual([]);
    } finally {
      f.cleanup();
    }
  },
);
it("retains an uncertain original when an explicit retry is currently denied", async () => {
  const f = invitationSessionFixture([issue]);
  try {
    f.setReply(async () => {
      throw platformError("denied");
    });
    await expect(f.owner.retry(issue.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.journal.read()).toEqual([issue]);
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "denied",
      pending: [{ status: "uncertain", error: { code: "denied" } }],
    });
    expect(f.generate).not.toHaveBeenCalled();
  } finally {
    f.cleanup();
  }
});
it("does not overwrite changed late journal intent under a revoke request", async () => {
  const f = invitationSessionFixture();
  try {
    await f.owner.refresh();
    const changed = instanceInvitationCommandSchema.parse({
      ...revoke,
      expectedVersion: 2,
    });
    f.originalJournal.put(changed);
    await expect(f.owner.revoke(revoke)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(f.originalJournal.read()).toEqual([changed]);
    expect(f.put).not.toHaveBeenCalled();
  } finally {
    f.cleanup();
  }
});

it("preserves an uncertain retry outcome when its denial observer retires the view", async () => {
  const f = invitationSessionFixture([issue]);
  const unsubscribe = f.owner.subscribe(() => {
    if (f.owner.getSnapshot().status === "denied") f.owner.close();
  });
  try {
    f.setReply(async () => {
      throw platformError("denied");
    });
    await expect(f.owner.retry(issue.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "idle",
      busy: false,
      pending: [{ status: "uncertain" }],
    });
    expect(f.originalJournal.read()).toEqual([issue]);
  } finally {
    unsubscribe();
    f.cleanup();
  }
});
it("drops transient material permanently after an observed authority loss", async () => {
  const f = invitationSessionFixture();
  try {
    await f.owner.refresh();
    await f.owner.issue(issue.requestId);
    f.setReply(async () => {
      throw platformError("denied");
    });
    await expect(f.owner.refresh()).rejects.toMatchObject({ code: "denied" });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "denied",
      invitations: null,
      outcomes: [{ hasToken: false }],
    });
    f.setReply(f.original);
    await f.owner.refresh();
    expect(() => f.owner.linkMaterial(issue.requestId, now)).toThrow(
      expect.objectContaining({ code: "not_found" }),
    );
    expect(f.generate).toHaveBeenCalledTimes(1);
  } finally {
    f.cleanup();
  }
});
it.each(["denied", "version_conflict"] as const)(
  "retires a definitive first %s failure without silently preparing another issue",
  async (code) => {
    const f = invitationSessionFixture();
    try {
      await f.owner.refresh();
      f.setReply(async () => {
        throw platformError(code);
      });
      await expect(f.owner.issue(issue.requestId)).rejects.toMatchObject({
        code,
      });
      expect(f.originalJournal.read()).toEqual([]);
      expect(f.owner.getSnapshot()).toMatchObject({
        pending: [],
        outcomes: [{ receipt: null, hasToken: false, error: { code } }],
      });
      await expect(f.owner.issue(issue.requestId)).rejects.toMatchObject({
        code,
      });
      expect(f.generate).toHaveBeenCalledTimes(1);
    } finally {
      f.cleanup();
    }
  },
);
it("keeps corrupt or changed original journal records available without dispatching them", async () => {
  const f = invitationSessionFixture([issue]);
  try {
    const key = f.storage.key(0)!;
    f.storage.setItem(
      key,
      JSON.stringify({ ...issue, tokenDigest: "00".repeat(32) }),
    );
    await expect(f.owner.retry(issue.requestId)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.owner.getSnapshot().recoveryError).toBe(true);
    expect(f.storage.getItem(key)).toContain("00".repeat(32));
    f.storage.setItem(key, "{private broken input");
    f.owner.recover();
    expect(f.owner.getSnapshot().recoveryError).toBe(true);
    expect(f.storage.getItem(key)).toBe("{private broken input");
    expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(
      "private broken input",
    );
    expect(f.transport.execute).not.toHaveBeenCalled();
  } finally {
    f.cleanup();
  }
});
it.each(["close", "dispose"] as const)(
  "does not return committed success when a receipt observer invokes %s",
  async (kind) => {
    const f = invitationSessionFixture();
    const unsubscribe = f.owner.subscribe(() => {
      if (
        f.owner.getSnapshot().outcomes.some((value) => value.receipt) &&
        f.owner.getSnapshot().busy
      ) {
        unsubscribe();
        if (kind === "close") f.owner.close();
        else f.owner.dispose();
      }
    });
    try {
      await f.owner.refresh();
      await expect(f.owner.issue(issue.requestId)).rejects.toMatchObject({
        code: "cancelled",
      });
      expect(f.receipts.size).toBe(1);
      expect(f.originalJournal.read()).toEqual([]);
      expect(f.owner.getSnapshot()).toMatchObject({
        status: kind === "close" ? "idle" : "closed",
        busy: false,
        invitations: null,
      });
      expect(JSON.stringify(f.owner.getSnapshot())).not.toContain(token);
    } finally {
      unsubscribe();
      f.cleanup();
    }
  },
);
it("keeps a stored original after parent retirement inside journal persistence", async () => {
  const f = invitationSessionFixture();
  try {
    await f.owner.refresh();
    f.put.mockImplementationOnce((command) => {
      f.originalJournal.put(command);
      f.lifetime.abort();
    });
    await expect(f.owner.issue(issue.requestId)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "closed",
      busy: false,
      pending: [],
      outcomes: [],
    });
    expect(f.originalJournal.read()).toEqual([issue]);
    expect(f.receipts.size).toBe(0);
  } finally {
    f.cleanup();
  }
});
it("cancels before mutation admission without deleting the stored original", async () => {
  const f = invitationSessionFixture();
  try {
    await f.owner.refresh();
    const outcome = expect(
      f.owner.issue(issue.requestId),
    ).rejects.toMatchObject({ code: "cancelled" });
    f.owner.close();
    await outcome;
    expect(f.receipts.size).toBe(0);
    expect(f.originalJournal.read()).toEqual([issue]);
    expect(f.owner.getSnapshot().busy).toBe(false);
  } finally {
    f.cleanup();
  }
});
it("refuses new actions and invalid identifiers without generation or journal admission", async () => {
  const f = invitationSessionFixture();
  try {
    await expect(f.owner.issue(issue.requestId)).rejects.toMatchObject({
      code: "retry_later",
    });
    for (const requestId of [null, "invalid", id(999)]) {
      if (requestId !== id(999))
        await expect(f.owner.issue(requestId)).rejects.toMatchObject({
          code: "invalid_input",
        });
      await expect(f.owner.retry(requestId)).rejects.toMatchObject({
        code: "invalid_input",
      });
    }
    await expect(
      f.owner.revoke({ ...revoke, token: "private" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(f.owner.refresh(-1)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.put).not.toHaveBeenCalled();
  } finally {
    f.cleanup();
  }
});
it("rejects wrong-instance mutation replies while retaining the original for explicit recovery", async () => {
  const f = invitationSessionFixture();
  try {
    await f.owner.refresh();
    f.setReply(async (call) => {
      const raw = await f.original(call);
      return call.operation === "instance-invitation.mutate"
        ? { ...f.commit(call.request), instanceId: id(4) }
        : raw;
    });
    await expect(f.owner.issue(issue.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.originalJournal.read()).toEqual([issue]);
    expect(f.receipts.size).toBe(1);
    f.setReply(f.original);
    await f.owner.retry(issue.requestId);
    expect(f.owner.linkMaterial(issue.requestId, now).token).toBe(token);
    expect(f.generate).toHaveBeenCalledTimes(1);
  } finally {
    f.cleanup();
  }
});
