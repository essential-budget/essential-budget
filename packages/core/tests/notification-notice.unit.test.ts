import { describe, expect, it } from "vitest";
import { requireNotificationNotice } from "../src/notification-notice.js";
import {
  notificationNoticeFixtures,
  noticeReferenceId,
} from "./notification-notice-fixture.js";

describe("retained personal event notices", () => {
  it("preserves every retained notice kind and historical actor fact without defaults", () => {
    const fixtures = notificationNoticeFixtures();
    expect(fixtures).toHaveLength(13);
    expect(new Set(fixtures.map((value) => value.kind)).size).toBe(13);
    for (const input of fixtures) {
      const before = JSON.stringify(input);
      expect(requireNotificationNotice(input.kind, input.parameters)).toEqual(
        input,
      );
      expect(
        requireNotificationNotice(input.kind, input.parameters).parameters,
      ).not.toBe(input.parameters);
      expect(JSON.stringify(input)).toBe(before);
    }
  });
  it("preserves optional absence, known permission choices, unknown actors and inactive connections", () => {
    const actor = {
      kind: "historical-user",
      id: null,
      label: "Synthetic removed member",
    };
    const values = [
      ...["view", "edit", "owner"].map((permission) => ({
        kind: "budget-invite",
        parameters: { version: 1, budgetName: "Synthetic", actor, permission },
      })),
      ...["member", "administrator"].map((role) => ({
        kind: "instance-invite",
        parameters: { version: 1, instanceName: "Synthetic", actor, role },
      })),
      {
        kind: "access-changed",
        parameters: {
          version: 1,
          budgetName: "Synthetic",
          actor,
          newPermission: "owner",
        },
      },
      {
        kind: "owner-demoted",
        parameters: {
          version: 1,
          budgetName: "Synthetic",
          newPermission: "view",
        },
      },
      ...["login-required", "permission-revoked", "connection-ended"].map(
        (reason) => ({
          kind: "bank-reauth-required",
          parameters: {
            version: 1,
            connection: {
              kind: "historical-bank-connection",
              id: noticeReferenceId(29000),
              institutionName: "Synthetic",
            },
            reason,
          },
        }),
      ),
      ...[0, Number.MAX_SAFE_INTEGER].map((amount) => ({
        kind: "receipt-price-low",
        parameters: {
          version: 1,
          productKey: "synthetic",
          productName: "Synthetic",
          amount,
          currency: "JPY",
        },
      })),
      ...[1, 9999].map((year) => ({
        kind: "receipt-recap-annual",
        parameters: { version: 1, year },
      })),
      {
        kind: "receipt-recap-annual",
        parameters: { version: 1, year: 2026, receiptsScanned: 0 },
      },
      {
        kind: "account-removal-notice",
        parameters: { version: 1, graceDays: Number.MAX_SAFE_INTEGER },
      },
    ];
    for (const input of values)
      expect(requireNotificationNotice(input.kind, input.parameters)).toEqual(
        input,
      );
  });
  it("rejects unsupported kinds, versions, nulls and unknown authority fields for every payload", () => {
    for (const input of notificationNoticeFixtures()) {
      for (const parameters of [
        null,
        [],
        {},
        { ...input.parameters, version: 2 },
        { ...input.parameters, version: "1" },
        { ...input.parameters, actorId: noticeReferenceId(1) },
        { ...input.parameters, actionUrl: "https://example.invalid" },
      ])
        expect(() => requireNotificationNotice(input.kind, parameters)).toThrow(
          "invalid_input",
        );
      for (const field of Object.keys(input.parameters))
        expect(() =>
          requireNotificationNotice(input.kind, {
            ...input.parameters,
            [field]: null,
          }),
        ).toThrow("invalid_input");
    }
    for (const kind of [
      null,
      "unknown",
      "system",
      "bill-due-digest",
      "theme-published",
      "support-reply",
    ])
      expect(() => requireNotificationNotice(kind, { version: 1 })).toThrow(
        "invalid_input",
      );
  });
  it("never treats actor snapshots as current authority or accepts a malformed connection", () => {
    const base = notificationNoticeFixtures()[0]!.parameters;
    for (const actor of [
      { kind: "user", id: noticeReferenceId(1), label: "Synthetic" },
      { kind: "historical-user", id: "bad", label: "Synthetic" },
      { kind: "historical-user", id: null, label: " " },
      {
        kind: "historical-user",
        id: null,
        label: "Synthetic",
        permission: "owner",
      },
      { kind: "historical-user", label: "Synthetic" },
    ])
      expect(() =>
        requireNotificationNotice("budget-invite", { ...base, actor }),
      ).toThrow("invalid_input");
    for (const connection of [
      { kind: "bank-connection", id: "bad", institutionName: "Synthetic" },
      {
        kind: "bank-connection",
        id: noticeReferenceId(29000),
        institutionName: " ",
      },
      {
        kind: "bank-connection",
        id: noticeReferenceId(29000),
        institutionName: "Synthetic",
        accessUrl: "https://example.invalid",
      },
      {
        kind: "other",
        id: noticeReferenceId(29000),
        institutionName: "Synthetic",
      },
    ])
      expect(() =>
        requireNotificationNotice("bank-connection-restored", {
          version: 1,
          connection,
        }),
      ).toThrow("invalid_input");
  });
  it("rejects unsupported permission, bank reason, amount, currency, year and counter boundaries", () => {
    const fixtures = notificationNoticeFixtures();
    const cases: [number, string, unknown[]][] = [
      [0, "permission", ["admin", false]],
      [1, "role", ["owner", "admin"]],
      [3, "newPermission", ["administrator"]],
      [3, "previousPermission", ["none"]],
      [7, "newPermission", ["owner"]],
      [8, "reason", ["premium-expired", "unknown"]],
      [10, "amount", [-1, 0.1, Number.MAX_SAFE_INTEGER + 1, Infinity, "123"]],
      [10, "currency", ["usd", "ABC"]],
      [10, "productKey", [" ", "\0"]],
      [11, "year", [0, 10000, 2026.1, "2026"]],
      [11, "receiptsScanned", [-1, 0.1, Number.MAX_SAFE_INTEGER + 1]],
      [12, "graceDays", [0, -1, 0.1, Number.MAX_SAFE_INTEGER + 1]],
    ];
    for (const [index, field, values] of cases) {
      const input = fixtures[index]!;
      for (const value of values)
        expect(() =>
          requireNotificationNotice(input.kind, {
            ...input.parameters,
            [field]: value,
          }),
        ).toThrow("invalid_input");
    }
  });
});
