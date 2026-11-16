import { describe, expect, it } from "vitest";
import {
  hostedDataConfiguration,
  hostedDataDestination,
  dataHttpFailure,
} from "../src/hosted-data-policy.js";
import { hostedUserCredential } from "../src/hosted-user.js";
import { responseLengthAllowed } from "../src/response-policy.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const reference = "a".repeat(20);
const origin = `https://${reference}.supabase.co`;
const config = {
  projectReference: reference,
  publishableKey: "sb_publishable_" + "p".repeat(32),
  userId: id,
};
const claims = {
  sub: id,
  session_id: other,
  role: "authenticated",
  iss: origin + "/auth/v1",
  aud: "authenticated",
};
const token = (value: unknown) =>
  "e30." +
  Buffer.from(JSON.stringify(value)).toString("base64url") +
  ".synthetic";

describe("hosted data destination, identity and failure policies", () => {
  it("accepts only a publishable project configuration", () => {
    expect(hostedDataConfiguration(config)).toEqual(config);
    for (const patch of [
      { projectReference: "https://example.invalid" },
      { publishableKey: "sb_secret_" + "s".repeat(32) },
      { userId: "invalid" },
      { secretKey: "private" },
    ])
      expect(() => hostedDataConfiguration({ ...config, ...patch })).toThrow(
        "invalid_input",
      );
    for (const [operation, rpc] of [
      ["bootstrap", "fn_session_bootstrap"],
      ["bootstrap.refresh", "fn_session_bootstrap"],
      ["budget.list", "fn_budgets_read"],
      ["home-dashboard.read", "fn_home_dashboard_read"],
      ["budget-members.read", "fn_budget_members_read"],
      ["notifications.read", "fn_notifications_read"],
      ["instance-invitation.mutate", "fn_instance_invitation_mutate"],
      ["instance-invitations.read", "fn_instance_invitations_read"],
      ["instance-member.lookup", "fn_instance_member_lookup"],
      ["instance-member-reset-issue.mutate", "fn_instance_member_reset_issue"],
      [
        "instance-member-reset-issue.read",
        "fn_instance_member_reset_issue_read",
      ],
      ["pending-budget-invitations.read", "fn_pending_budget_invitations_read"],
      ["invitation-blocks.read", "fn_invitation_blocks_read"],
      ["invitation-block.mutate", "fn_invitation_block_mutate"],
      ["budget-sharing-invitations.read", "fn_budget_sharing_invitations_read"],
      ["budget-invitation-cancel.mutate", "fn_budget_invitation_cancel"],
      ["budget-sharing-mode.mutate", "fn_budget_sharing_mode_set"],
      ["budget-invitation-issue.mutate", "fn_budget_invitation_issue"],
      ["budget-invitation-role.mutate", "fn_budget_invitation_role_set"],
      ["budget-invitation-bind.mutate", "fn_budget_invitation_bind"],
      ["budget-invitation-response.mutate", "fn_budget_invitation_respond"],
      ["account.list", "fn_accounts_read"],
      ["account-deletion.read", "fn_account_deletion_read"],
      ["category-deletion.read", "fn_category_deletion_read"],
      ["flow-deletion.read", "fn_flow_deletion_read"],
      ["schedule-deletion.read", "fn_schedule_deletion_read"],
      ["schedule-timing.read", "fn_schedule_timing_read"],
      ["flow-schedule-overview.read", "fn_flow_schedule_overview_read"],
      ["budget-occurrences.read", "fn_budget_occurrences_read"],
      ["history-transactions.read", "fn_history_transactions_read"],
      ["history-search.read", "fn_history_search_read"],
      ["category.list", "fn_categories_read"],
      ["flow.list", "fn_flows_read"],
      ["budget-ownership.read", "fn_budget_ownership_read"],
      ["budget-deletion.read", "fn_budget_deletion_read"],
      ["changes.read", "fn_changes_read"],
      ["budget.mutate", "fn_budget_mutate"],
      ["onboarding.mutate", "fn_onboarding_complete"],
      ["timezone.mutate", "fn_timezone_mutate"],
      ["budget-navigation.read", "fn_budget_navigation_read"],
      ["budget-navigation.mutate", "fn_budget_navigation_mutate"],
      ["account.mutate", "fn_account_mutate"],
      ["category.mutate", "fn_category_mutate"],
      ["flow.mutate", "fn_flow_mutate"],
      ["flow-category-replacement.mutate", "fn_flow_category_replace"],
      ["flow-account-replacement.mutate", "fn_flow_account_replace"],
      ["transaction.mutate", "fn_transaction_mutate"],
      ["occurrence.mutate", "fn_occurrence_mutate"],
      ["occurrence-save.mutate", "fn_occurrence_save"],
      ["occurrence-move.mutate", "fn_occurrence_move"],
      ["resolution.mutate", "fn_resolution_mutate"],
      ["history-deletion.mutate", "fn_history_delete"],
      ["job.read", "fn_job_read"],
      ["job.mutate", "fn_job_cancel"],
      ["search.mutate", "fn_search_reindex"],
      ["backup.read", "fn_backup_read"],
      ["backup.mutate", "fn_backup_create"],
      ["backup.list", "fn_backup_list"],
      ["backup.retained.list", "fn_retained_budgets_read"],
      ["backup.jobs", "fn_backup_jobs"],
      ["backup.download.mutate", "fn_backup_download"],
      ["backup.export.read", "fn_backup_download_metadata"],
      ["restore.stage.mutate", "fn_restore_stage"],
      ["restore.commit.mutate", "fn_restore_commit"],
      ["restore.result.read", "fn_restore_result"],
      ["restore.admission.read", "fn_restore_admission"],
      ["recovery-key.read", "fn_recovery_key_read"],
      ["recovery-key.mutate", "fn_recovery_key_enroll"],
      ["recovery-key.rotate.mutate", "fn_recovery_key_rotate"],
    ])
      expect(hostedDataDestination(reference, operation)).toBe(
        origin + "/rest/v1/rpc/" + rpc,
      );
    for (const operation of [
      "__proto__",
      "/auth/v1/user",
      "budget.mutate?token=private",
      null,
    ])
      expect(() => hostedDataDestination(reference, operation)).toThrow(
        "invalid_input",
      );
  });

  it("pins decoded routing claims to the selected subject and project without claiming signature verification", () => {
    for (const aud of [
      "authenticated",
      ["authenticated"],
      ["another", "authenticated"],
    ]) {
      const accessToken = token({ ...claims, aud, label: "Café 😀" });
      expect(
        hostedUserCredential({ userId: id, accessToken }, id, reference),
      ).toBe(accessToken);
    }
    for (const payload of [
      { ...claims, sub: other },
      { ...claims, iss: "https://example.invalid/auth/v1" },
      { ...claims, role: "service_role" },
      { ...claims, session_id: "invalid" },
      { ...claims, aud: [] },
      { ...claims, aud: "anon" },
      null,
    ])
      expect(() =>
        hostedUserCredential(
          { userId: id, accessToken: token(payload) },
          id,
          reference,
        ),
      ).toThrow("unauthenticated");
    for (const accessToken of [
      "a.b.c",
      "a._w.c",
      "a.bm90LWpzb24.c",
      "sb_secret_" + "s".repeat(32),
      "a".repeat(16385),
    ])
      expect(() =>
        hostedUserCredential({ userId: id, accessToken }, id, reference),
      ).toThrow("unauthenticated");
    expect(() =>
      hostedUserCredential(
        { userId: other, accessToken: token(claims) },
        id,
        reference,
      ),
    ).toThrow("unauthenticated");
    expect(() =>
      hostedUserCredential(
        { userId: id, accessToken: token(claims), refreshToken: "private" },
        id,
        reference,
      ),
    ).toThrow("unauthenticated");
    expect(() =>
      hostedUserCredential(
        { userId: id, accessToken: token(claims) },
        "invalid",
        reference,
      ),
    ).toThrow("unauthenticated");
    expect(() =>
      hostedUserCredential(
        { userId: id, accessToken: token(claims) },
        id,
        "invalid",
      ),
    ).toThrow("unauthenticated");
  });

  it("validates declared response lengths independently of streamed byte enforcement", () => {
    for (const length of [null, "0", "10"])
      expect(responseLengthAllowed(length, 10)).toBe(true);
    for (const length of ["11", "-1", "01", "1.0", "1e1", "x", "12345678901"])
      expect(responseLengthAllowed(length, 10)).toBe(false);
    for (const maximum of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
      expect(responseLengthAllowed(null, maximum)).toBe(false);
    expect(responseLengthAllowed("0", 0)).toBe(true);
  });

  it("maps exact database failures and known HTTP refusals without raw diagnostics", () => {
    expect(
      dataHttpFailure(401, { message: "private" }, "budget.mutate").code,
    ).toBe("unauthenticated");
    expect(dataHttpFailure(429, null, "budget.mutate")).toMatchObject({
      code: "retry_later",
      retryable: true,
    });
    expect(
      dataHttpFailure(
        403,
        { code: "42501", message: "EB_UNAUTHENTICATED", details: "private" },
        "bootstrap",
      ).code,
    ).toBe("unauthenticated");
    expect(
      dataHttpFailure(
        400,
        { code: "P0001", message: "EB_VERSION_CONFLICT" },
        "budget.mutate",
      ),
    ).toMatchObject({ code: "version_conflict", parameters: {} });
    expect(
      dataHttpFailure(403, { message: "private" }, "budget.mutate").code,
    ).toBe("denied");
    expect(dataHttpFailure(500, null, "bootstrap").code).toBe("retry_later");
    expect(dataHttpFailure(500, null, "budget.mutate")).toMatchObject({
      code: "transport_outcome_unknown",
      retryable: false,
    });
  });
});

it("treats list transport and SQL failures as read outcomes", () => {
  expect(dataHttpFailure(502, null, "budget.list").code).toBe("retry_later");
  expect(
    dataHttpFailure(400, { code: "42501", message: "EB_DENIED" }, "budget.list")
      .code,
  ).toBe("denied");
});
