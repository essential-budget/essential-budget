import { z } from "zod";
import { instanceMemberLookupRequestSchema } from "@essential-budget/core/instance-member-lookup";
import {
  instanceMemberResetIssueSchema,
  instanceMemberResetIssueReceiptSchema,
} from "@essential-budget/core/instance-member-reset";
import { browserInstanceInvitationsFixture } from "./browser-instance-invitations-fixture.js";
import {
  memberLookupResult,
  memberLookupId as id,
} from "./instance-member-lookup-fixture.js";
import { resetIssueReceipt } from "./instance-member-reset-fixture.js";
import { authResponse } from "./browser-auth-fixture.js";

export function browserInstanceMemberResetFixture(
  options: Parameters<typeof browserInstanceInvitationsFixture>[0] = {},
) {
  const f = browserInstanceInvitationsFixture(options),
    writes: ReturnType<typeof instanceMemberResetIssueSchema.parse>[] = [],
    reads: ReturnType<typeof instanceMemberResetIssueSchema.parse>[] = [],
    receipts = new Map<
      string,
      {
        intent: ReturnType<typeof instanceMemberResetIssueSchema.parse>;
        receipt: ReturnType<typeof instanceMemberResetIssueReceiptSchema.parse>;
      }
    >();
  let role: "administrator" | "member" = "administrator",
    lost = false,
    nextId = 4700;
  const denied = (url: string) =>
    authResponse(url, { code: "42501", message: "EB_DENIED" }, 403);
  f.overrides.set("fn_instance_member_lookup", (url, init) => {
    if (role !== "administrator") return denied(url);
    const request = z
      .strictObject({ request: instanceMemberLookupRequestSchema })
      .parse(JSON.parse(String(init.body))).request;
    return authResponse(url, memberLookupResult(request.email));
  });
  f.overrides.set("fn_instance_member_reset_issue", (url, init) => {
    const command = z
      .strictObject({ request: instanceMemberResetIssueSchema })
      .parse(JSON.parse(String(init.body))).request;
    writes.push(command);
    if (role !== "administrator") return denied(url);
    let known = receipts.get(command.requestId);
    if (known && JSON.stringify(known.intent) !== JSON.stringify(command))
      return authResponse(
        url,
        { code: "22023", message: "EB_DUPLICATE_REQUEST_MISMATCH" },
        400,
      );
    if (!known) {
      known = {
        intent: command,
        receipt: instanceMemberResetIssueReceiptSchema.parse({
          ...resetIssueReceipt,
          requestId: command.requestId,
          target: command.target,
          resetId: id(nextId++),
          scopeRevision: ++f.server.revision,
        }),
      };
      receipts.set(command.requestId, known);
    }
    if (lost) {
      lost = false;
      throw new Error("Synthetic lost committed reset grant reply");
    }
    return authResponse(url, known.receipt);
  });
  f.overrides.set("fn_instance_member_reset_issue_read", (url, init) => {
    const command = z
      .strictObject({ request: instanceMemberResetIssueSchema })
      .parse(JSON.parse(String(init.body))).request;
    reads.push(command);
    if (role !== "administrator") return denied(url);
    const known = receipts.get(command.requestId);
    if (known && JSON.stringify(known.intent) !== JSON.stringify(command))
      return authResponse(
        url,
        { code: "22023", message: "EB_DUPLICATE_REQUEST_MISMATCH" },
        400,
      );
    return authResponse(url, known?.receipt ?? null);
  });
  return {
    ...f,
    resetWrites: writes,
    resetReads: reads,
    resetReceipts: receipts,
    setRole(value: typeof role) {
      role = value;
      f.setRole(value);
    },
    loseResetReply() {
      lost = true;
    },
  };
}
