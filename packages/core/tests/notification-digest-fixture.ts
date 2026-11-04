import type { NotificationDigest } from "../src/notification-digest.js";
const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
export function notificationDigestFixture(): NotificationDigest {
  return {
    version: 1,
    digestDate: "2026-11-04",
    leadDays: 7,
    bills: [
      {
        budget: { kind: "budget", id: id(20), name: "Synthetic dollar budget" },
        flow: { kind: "flow", id: id(42), name: "Synthetic first bill" },
        currency: "USD",
        amount: 1200,
        dueDate: "2026-11-05",
      },
      {
        budget: { kind: "budget", id: id(20), name: "Synthetic dollar budget" },
        flow: { kind: "flow", id: id(42), name: "Synthetic later bill" },
        currency: "USD",
        amount: 300,
        dueDate: "2026-11-06",
      },
      {
        budget: { kind: "budget", id: id(21), name: "Synthetic yen budget" },
        flow: { kind: "flow", id: id(42), name: "Synthetic yen bill" },
        currency: "JPY",
        amount: 900,
        dueDate: "2026-11-05",
      },
      {
        budget: {
          kind: "historical-budget",
          id: id(28000),
          name: "Synthetic removed budget",
        },
        flow: {
          kind: "historical-flow",
          id: id(28001),
          name: "Synthetic historical bill",
        },
        currency: "USD",
        amount: 500,
        dueDate: "2026-11-03",
      },
    ],
    totals: [
      { currency: "USD", amount: 2000 },
      { currency: "JPY", amount: 900 },
    ],
  };
}
