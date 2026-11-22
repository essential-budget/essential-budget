import { expect, it, vi } from "vitest";
import { withResetAdapter } from "./instance-member-reset-platform-fixture.js";
import { id } from "./mutation-fixture.js";
import { createInstanceMemberResetIssueSession } from "../../packages/platform/src/instance-member-reset-issue-session.js";
import { createBrowserInstanceMemberResetIssueJournal } from "../../packages/platform/src/instance-member-reset-issue-journal.js";
import { instanceInvitationTokenDigest } from "../../packages/platform/src/instance-invitation-digest.js";
import { storageFixture } from "../../packages/platform/tests/instance-admission-browser-fixture.js";

async function ownerFixture(
  f: Parameters<Parameters<typeof withResetAdapter>[0]>[0],
) {
  const storage = storageFixture(),
    parent = new AbortController(),
    journal = createBrowserInstanceMemberResetIssueJournal(storage.storage, {
      projectReference: "a".repeat(20),
      instanceId: f.context.instanceId,
      actorId: f.context.userId,
    }),
    invalidated = vi.fn();
  const selection = await f.data.lookupInstanceMember(f.context, {
    email: "member2@example.test",
  });
  expect(selection.status).toBe("found");
  let token = "01".repeat(32);
  const options = {
    context: f.context,
    projectReference: "a".repeat(20),
    lifetime: parent.signal,
    data: f.data,
    journal,
    invalidated,
    tokens: {
      generate: () => ({
        token,
        tokenDigest: instanceInvitationTokenDigest(token),
      }),
    },
  };
  return {
    storage,
    selection,
    journal,
    parent,
    invalidated,
    options,
    owner: createInstanceMemberResetIssueSession(options),
    replaceToken() {
      token = "02".repeat(32);
    },
  };
}

it("recovers lost committed issuance across owner replacement without another grant or raw material", async () => {
  await withResetAdapter(async (f) => {
    const h = await ownerFixture(f);
    try {
      f.loseNextWrite();
      await expect(h.owner.issue(id(4500), h.selection)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(
        await f.database.sql(
          "SELECT count(*) FROM eb_private.instance_member_resets;",
        ),
      ).toBe("1");
      const serialized = [...h.storage.values.values()].join("");
      expect(serialized).not.toContain("01".repeat(32));
      h.owner.dispose();
      const next = createInstanceMemberResetIssueSession(h.options);
      try {
        await expect(next.issue(id(4500), h.selection)).rejects.toMatchObject({
          code: "transport_outcome_unknown",
        });
        const receipt = await next.checkOriginal(id(4500));
        expect(receipt).toMatchObject({
          actorId: f.context.userId,
          instanceId: f.context.instanceId,
          target: { userId: id(2) },
        });
        expect(next.getSnapshot().entries[0]).toMatchObject({
          status: "observed",
          hasMaterial: false,
          receiptSaved: true,
        });
        expect(
          f.calls.filter(
            (call) => call === "instance-member-reset-issue.mutate",
          ),
        ).toHaveLength(1);
        expect(
          await f.database.sql(
            "SELECT count(*) FROM eb_private.instance_member_resets;",
          ),
        ).toBe("1");
      } finally {
        next.dispose();
      }
    } finally {
      h.parent.abort();
      h.owner.dispose();
    }
  });
});

it.each([
  [
    "role",
    `UPDATE public.instance_members SET role='member',version=version+1 WHERE user_id='${id(1)}';`,
    "denied",
  ],
  [
    "session",
    `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
    "unauthenticated",
  ],
] as const)(
  "retires scoped material when actual %s authority no longer permits recovery",
  async (_kind, change, code) => {
    await withResetAdapter(async (f) => {
      const h = await ownerFixture(f);
      try {
        const receipt = await h.owner.issue(id(4500), h.selection);
        expect(receipt).not.toBeNull();
        await f.database.sql(change);
        await expect(h.owner.checkOriginal(id(4500))).rejects.toMatchObject({
          code,
        });
        expect(h.owner.getSnapshot()).toMatchObject({
          status: "closed",
          entries: [],
          busy: false,
        });
        expect(h.invalidated).toHaveBeenCalledWith(
          expect.objectContaining({ code }),
        );
        expect(h.journal.read()[0]?.receipt).toEqual(receipt);
      } finally {
        h.parent.abort();
        h.owner.dispose();
      }
    });
  },
);

it("withdraws the old local capability after a new SQL grant supersedes it while retaining immutable originals", async () => {
  await withResetAdapter(async (f) => {
    const h = await ownerFixture(f);
    try {
      const first = await h.owner.issue(id(4500), h.selection);
      h.replaceToken();
      const second = await h.owner.issue(id(4502), h.selection);
      expect(second?.resetId).not.toBe(first?.resetId);
      expect(() => h.owner.issuedMaterial(id(4500), first?.issuedAt)).toThrow();
      expect(h.owner.issuedMaterial(id(4502), second?.issuedAt).token).toBe(
        "02".repeat(32),
      );
      await expect(h.owner.checkOriginal(id(4500))).resolves.toEqual(first);
      expect(
        await f.database.sql(
          `SELECT state FROM eb_private.instance_member_resets WHERE request_id='${id(4500)}';`,
        ),
      ).toBe("superseded");
      expect(
        await f.database.sql(
          "SELECT count(*) FROM eb_private.instance_member_resets;",
        ),
      ).toBe("2");
      expect(
        f.calls.filter((call) => call === "instance-member-reset-issue.mutate"),
      ).toHaveLength(2);
    } finally {
      h.parent.abort();
      h.owner.dispose();
    }
  });
});

it("preserves a refused stale selection without issuing again during an absent original read", async () => {
  await withResetAdapter(async (f) => {
    const h = await ownerFixture(f);
    try {
      await f.database.sql(
        `UPDATE public.users SET version=version+1 WHERE id='${id(2)}';`,
      );
      await expect(h.owner.issue(id(4500), h.selection)).rejects.toMatchObject({
        code: "version_conflict",
      });
      expect(h.owner.getSnapshot().entries[0]).toMatchObject({
        receipt: null,
        hasMaterial: false,
      });
      await expect(h.owner.checkOriginal(id(4500))).resolves.toBeNull();
      expect(h.owner.getSnapshot().entries[0]?.status).toBe("not-recorded");
      expect(
        await f.database.sql(
          "SELECT count(*) FROM eb_private.instance_member_resets;",
        ),
      ).toBe("0");
      expect(
        f.calls.filter((call) => call === "instance-member-reset-issue.mutate"),
      ).toHaveLength(1);
      const current = await f.data.lookupInstanceMember(f.context, {
        email: "member2@example.test",
      });
      await expect(h.owner.issue(id(4502), current)).resolves.toMatchObject({
        requestId: id(4502),
        target: { userVersion: 3 },
      });
      expect(
        await f.database.sql(
          "SELECT count(*) FROM eb_private.instance_member_resets;",
        ),
      ).toBe("1");
    } finally {
      h.parent.abort();
      h.owner.dispose();
    }
  });
});
