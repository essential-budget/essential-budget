import { describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@essential-budget/core";
import {
  createBrowserBudgetInvitationIssueJournal,
  createBrowserBudgetInvitationRoleJournal,
  createBrowserBudgetInvitationBindJournal,
} from "../src/budget-invitation-write-journals.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
import {
  invitationIssueCommand,
  invitationRoleCommand,
  invitationBindCommand,
} from "./budget-invitation-writes-fixture.js";
const context: SessionContext = {
  connectionId: id(90),
  generation: 1,
  mode: "hosted",
  instanceId: id(91),
  userId: id(1),
};
const reference = "a".repeat(20);
function untrusted<C>(journal: {
  read(): C[];
  put(command: C): void;
  remove(requestId: string): void;
}) {
  return { ...journal, put: (input: unknown) => journal.put(input as C) };
}
const cases = [
  {
    kind: "issue",
    command: invitationIssueCommand,
    create: (
      storage: Storage,
      project = reference,
      scope = context,
      budget = id(20),
    ) =>
      untrusted(
        createBrowserBudgetInvitationIssueJournal(
          storage,
          project,
          scope,
          budget,
        ),
      ),
  },
  {
    kind: "role",
    command: invitationRoleCommand,
    create: (
      storage: Storage,
      project = reference,
      scope = context,
      budget = id(20),
    ) =>
      untrusted(
        createBrowserBudgetInvitationRoleJournal(
          storage,
          project,
          scope,
          budget,
        ),
      ),
  },
  {
    kind: "bind",
    command: invitationBindCommand,
    create: (
      storage: Storage,
      project = reference,
      scope = context,
      budget = id(20),
    ) =>
      untrusted(
        createBrowserBudgetInvitationBindJournal(
          storage,
          project,
          scope,
          budget,
        ),
      ),
  },
];
describe.each(cases)(
  "durable invitation $kind journal",
  ({ command, create }) => {
    it("retains exact minimal intent across reloads, session generations and tabs", () => {
      const storage = memoryStorage(),
        journal = create(storage),
        tab = create(storage, reference, {
          ...context,
          connectionId: id(92),
          generation: 2,
        });
      journal.put(command);
      journal.put(command);
      const other = { ...command, requestId: id(1009) };
      tab.put(other);
      expect(journal.read()).toEqual([command, other]);
      expect(JSON.parse(storage.getItem(storage.key(0)!)!)).toEqual(command);
      tab.remove(command.requestId);
      expect(create(storage).read()).toEqual([other]);
    });
    it("isolates projects, instances, users and budgets and validates scope before storage", () => {
      const storage = memoryStorage(),
        journal = create(storage);
      journal.put(command);
      for (const isolated of [
        create(storage, "b".repeat(20)),
        create(storage, reference, { ...context, instanceId: id(92) }),
        create(storage, reference, { ...context, userId: id(2) }),
        create(storage, reference, context, id(21)),
      ]) {
        expect(isolated.read()).toEqual([]);
        isolated.remove(command.requestId);
        expect(journal.read()).toEqual([command]);
      }
      expect(() => journal.put({ ...command, budgetId: id(21) })).toThrow();
      expect(() => create(storage, "invalid")).toThrow();
      expect(() =>
        create(storage, reference, { ...context, mode: "local" }),
      ).toThrow();
      expect(() => create(storage, reference, context, "invalid")).toThrow();
    });
    it("captures namespace fields before a caller mutates its context", () => {
      const storage = memoryStorage(),
        mutable = { ...context },
        journal = create(storage, reference, mutable);
      journal.put(command);
      mutable.userId = id(2);
      mutable.instanceId = id(92);
      expect(journal.read()).toEqual([command]);
      expect(create(storage, reference, mutable).read()).toEqual([]);
    });
    it("refuses changed intent or private server fields without discarding the original", () => {
      const storage = memoryStorage(),
        journal = create(storage);
      journal.put(command);
      for (const patch of [
        { role: "owner" },
        { actorId: id(2) },
        { token: "private" },
        { recipientId: id(2) },
        { blocked: false },
        { createdAt: "2026-11-14T12:00:00.000Z" },
      ])
        expect(() => journal.put({ ...command, ...patch })).toThrow();
      expect(() => journal.remove("invalid")).toThrow();
      expect(journal.read()).toEqual([command]);
    });
    it.each([
      "invalid-json",
      "empty",
      "foreign-budget",
      "foreign-request",
      "private",
      "too-large",
    ] as const)("surfaces %s corruption while retaining its bytes", (kind) => {
      const storage = memoryStorage(),
        journal = create(storage);
      journal.put(command);
      const key = storage.key(0)!;
      const raw =
        kind === "invalid-json"
          ? "invalid-json"
          : kind === "empty"
            ? "{}"
            : kind === "too-large"
              ? " ".repeat(4097)
              : JSON.stringify({
                  ...command,
                  ...(kind === "foreign-budget"
                    ? { budgetId: id(21) }
                    : kind === "foreign-request"
                      ? { requestId: id(1009) }
                      : { blocked: true }),
                });
      storage.setItem(key, raw);
      expect(() => journal.read()).toThrow();
      expect(storage.getItem(key)).toBe(raw);
    });
    it("ignores unrelated data and tolerates concurrent record removal", () => {
      const storage = memoryStorage(),
        journal = create(storage);
      storage.setItem("unrelated", "invalid-json");
      expect(journal.read()).toEqual([]);
      journal.put(command);
      const get = storage.getItem.bind(storage);
      vi.spyOn(storage, "getItem").mockImplementation((key) =>
        key === "unrelated" ? get(key) : null,
      );
      expect(journal.read()).toEqual([]);
      expect(storage.getItem("unrelated")).toBe("invalid-json");
    });
    it("keeps underlying storage failures visible and preserves recoverable intent", () => {
      const storage = memoryStorage(),
        journal = create(storage),
        failure = new Error("Synthetic storage unavailable");
      journal.put(command);
      for (const method of ["setItem", "getItem", "removeItem"] as const) {
        const spy = vi.spyOn(storage, method).mockImplementation(() => {
          throw failure;
        });
        expect(() =>
          method === "setItem"
            ? journal.put(command)
            : method === "getItem"
              ? journal.read()
              : journal.remove(command.requestId),
        ).toThrow(failure);
        spy.mockRestore();
      }
      expect(journal.read()).toEqual([command]);
    });
  },
);
it("keeps issuance, role and binding namespaces independent and normalizes only issuance email", () => {
  const storage = memoryStorage(),
    issue = createBrowserBudgetInvitationIssueJournal(
      storage,
      reference,
      context,
      id(20),
    ),
    role = createBrowserBudgetInvitationRoleJournal(
      storage,
      reference,
      context,
      id(20),
    ),
    bind = createBrowserBudgetInvitationBindJournal(
      storage,
      reference,
      context,
      id(20),
    );
  bind.put({
    ...invitationBindCommand,
    requestId: invitationIssueCommand.requestId,
  });
  issue.put({
    ...invitationIssueCommand,
    email: " RECIPIENT@EXAMPLE.INVALID ",
  });
  role.put({
    ...invitationRoleCommand,
    requestId: invitationIssueCommand.requestId,
  });
  expect(issue.read()).toEqual([invitationIssueCommand]);
  expect(role.read()).toEqual([
    { ...invitationRoleCommand, requestId: invitationIssueCommand.requestId },
  ]);
  issue.put(invitationIssueCommand);
  expect(() =>
    role.put({
      ...invitationRoleCommand,
      requestId: invitationIssueCommand.requestId,
      expectedVersion: 2,
    }),
  ).toThrow();
  issue.remove(invitationIssueCommand.requestId);
  expect(role.read()).toHaveLength(1);
  expect(bind.read()).toEqual([
    { ...invitationBindCommand, requestId: invitationIssueCommand.requestId },
  ]);
  bind.remove(invitationIssueCommand.requestId);
  expect(role.read()).toHaveLength(1);
});
