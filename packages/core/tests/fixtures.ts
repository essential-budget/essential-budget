import type {
  Account,
  Category,
  Flow,
  FlowCalculation,
  OccurrenceChange,
  Schedule,
  ScheduleTiming,
} from "../src/index.js";
export const id = (number: number) =>
  `00000000-0000-4000-8000-${number.toString().padStart(12, "0")}`;
type Monthly = Extract<ScheduleTiming, { kind: "monthly" }>;
type Weekly = Extract<ScheduleTiming, { kind: "weekly" }>;
export const monthly = (patch: Partial<Monthly> = {}): Monthly => ({
  kind: "monthly",
  startDate: "2026-01-01",
  endDate: null,
  intervalEvery: 1,
  monthDays: [1, 15],
  startingPosition: 1,
  ...patch,
});
export const weekly = (patch: Partial<Weekly> = {}): Weekly => ({
  kind: "weekly",
  startDate: "2026-01-01",
  endDate: null,
  intervalEvery: 1,
  weekdays: [2, 6],
  startingPosition: 1,
  ...patch,
});
export const schedule = (patch: Partial<Schedule> = {}): Schedule => ({
  id: id(2),
  amount: 10000,
  timing: monthly(),
  resolvedPositions: [],
  deletedPositions: [],
  ...patch,
});
export const account = (patch: Partial<Account> = {}): Account => ({
  id: id(3),
  name: "Checking",
  balance: 50000,
  ...patch,
});
export const category = (patch: Partial<Category> = {}): Category => ({
  id: id(4),
  type: "expense",
  sortOrder: "1",
  ...patch,
});
export const flow = (patch: Partial<Flow> = {}): Flow => ({
  id: id(1),
  name: "Utilities",
  description: "Synthetic bill",
  accountId: id(3),
  categoryId: id(4),
  transferToAccountId: null,
  sortOrder: "1",
  spansPeriod: false,
  schedules: [schedule()],
  ...patch,
});
export const change = (
  patch: Partial<OccurrenceChange> = {},
): OccurrenceChange => ({
  flowId: id(1),
  scheduleId: id(2),
  position: 1,
  transactions: [],
  actualAmount: null,
  ...patch,
});
export const calculation = (
  patch: Partial<FlowCalculation> = {},
): FlowCalculation => ({
  flows: [flow()],
  accounts: [account()],
  categories: [category()],
  changes: [],
  from: null,
  until: "2026-02-01",
  locale: "en-US",
  ...patch,
});
export function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
