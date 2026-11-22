import { expect, it } from "vitest";
import { instanceMemberResetIssueSchema } from "../../packages/core/src/instance-member-reset.js";
import { id } from "./mutation-fixture.js";
import { withResetAdapter as withAdapter } from "./instance-member-reset-platform-fixture.js";

const command = instanceMemberResetIssueSchema.parse({
  command: "instance-member-reset.issue",
  requestId: id(4500),
  tokenDigest: "ab".repeat(32),
  target: {
    userId: id(2),
    email: "member2@example.test",
    userVersion: 2,
    membershipVersion: 1,
  },
});

it("recovers committed issuance without another write and retains the original after supersession", async () => {
  await withAdapter(
    async ({ data, context, database, calls, loseNextWrite }) => {
      await expect(
        data.readInstanceMemberResetIssue(context, command),
      ).resolves.toBeNull();
      loseNextWrite();
      await expect(
        data.issueInstanceMemberReset(context, command),
      ).rejects.toMatchObject({
        code: "transport_outcome_unknown",
        requestId: command.requestId,
      });
      expect(
        await database.sql(
          "SELECT count(*) FROM eb_private.instance_member_resets;",
        ),
      ).toBe("1");
      const recovered = await data.readInstanceMemberResetIssue(
        context,
        command,
      );
      expect(recovered).toMatchObject({
        actorId: context.userId,
        instanceId: context.instanceId,
        target: command.target,
      });
      expect(recovered).not.toHaveProperty("tokenDigest");
      const reads = calls.filter(
        (operation) => operation === "instance-member-reset-issue.read",
      ).length;
      const newer = await data.issueInstanceMemberReset(context, {
        ...command,
        requestId: id(4502),
        tokenDigest: "cd".repeat(32),
      });
      expect(newer.resetId).not.toBe(recovered?.resetId);
      await expect(
        data.readInstanceMemberResetIssue(context, command),
      ).resolves.toEqual(recovered);
      expect(
        calls.filter(
          (operation) => operation === "instance-member-reset-issue.mutate",
        ),
      ).toHaveLength(2);
      expect(
        calls.filter(
          (operation) => operation === "instance-member-reset-issue.read",
        ),
      ).toHaveLength(reads + 1);
      expect(
        await database.sql(
          `SELECT state FROM eb_private.instance_member_resets WHERE request_id='${command.requestId}';`,
        ),
      ).toBe("superseded");
      expect(
        await database.sql(
          "SELECT count(*) FROM eb_private.instance_member_resets;",
        ),
      ).toBe("2");
    },
  );
});

it.each([
  [
    "administrator role",
    `UPDATE public.instance_members SET role='member',version=version+1 WHERE user_id='${id(1)}';`,
    "denied",
  ],
  [
    "session",
    `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
    "unauthenticated",
  ],
] as const)(
  "requires current %s when recovering a historical receipt",
  async (_name, change, code) => {
    await withAdapter(async ({ data, context, database }) => {
      await data.issueInstanceMemberReset(context, command);
      await database.sql(change);
      await expect(
        data.readInstanceMemberResetIssue(context, command),
      ).rejects.toMatchObject({ code });
      expect(
        await database.sql(
          "SELECT count(*) FROM eb_private.instance_member_resets;",
        ),
      ).toBe("1");
    });
  },
);

it("refuses changed original intent while preserving the committed receipt", async () => {
  await withAdapter(async ({ data, context, database }) => {
    const receipt = await data.issueInstanceMemberReset(context, command);
    await expect(
      data.readInstanceMemberResetIssue(context, {
        ...command,
        tokenDigest: "ef".repeat(32),
      }),
    ).rejects.toMatchObject({ code: "duplicate_request_mismatch" });
    await expect(
      data.readInstanceMemberResetIssue(context, command),
    ).resolves.toEqual(receipt);
    expect(
      await database.sql(
        "SELECT count(*) FROM eb_private.instance_member_resets;",
      ),
    ).toBe("1");
  });
});
