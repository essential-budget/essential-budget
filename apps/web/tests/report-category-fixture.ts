import {
  budgetOccurrencesSchema,
  prepareReportForecast,
  prepareCategoryReport,
} from "@essential-budget/platform";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export function categoryData(mixedHistory = false) {
  const metadata = {
    budgetId: id(20),
    version: 1,
    createdAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
  };
  const labels = { description: null, sortOrder: "1", iconName: null };
  const timing = {
    kind: "monthly",
    startDate: "2026-01-01",
    endDate: null,
    intervalEvery: 1,
    monthDays: [1, 15],
    startingPosition: 1,
  };
  const data = budgetOccurrencesSchema.parse({
    budgetId: id(20),
    permission: "edit",
    scopeRevision: 1,
    changes: [],
    openTransactions: [],
    accounts: [
      {
        ...metadata,
        ...labels,
        id: id(3),
        name: "Synthetic account",
        type: "checking",
        balance: 1000,
        bankAccountId: null,
        lastModifiedBy: null,
      },
    ],
    categories: [
      {
        ...metadata,
        ...labels,
        id: id(4),
        name: "Synthetic category",
        type: "expense",
        parentId: null,
      },
      {
        ...metadata,
        ...labels,
        id: id(6),
        name: "Synthetic child",
        type: "expense",
        parentId: id(4),
      },
    ],
    flows: [1, 2].map((n) => ({
      ...metadata,
      id: id(10 + n),
      name: `Synthetic flow ${n}`,
      description: null,
      sortOrder: String(n),
      accountId: id(3),
      categoryId: id(n === 1 ? 4 : 6),
      transferToAccountId: null,
      autoPay: false,
      showProgress: true,
      spansPeriod: false,
      bankDescription: null,
      schedules: [
        {
          ...metadata,
          ...timing,
          id: id(30 + n),
          flowId: id(10 + n),
          amount: n * 100,
          oneTimeDate: null,
          weekdays: [],
          resolvedPositions: n === 1 ? [1] : [],
          deletedPositions: [],
        },
      ],
    })),
    history: [
      {
        ...metadata,
        id: id(90),
        flowId: id(11),
        scheduleId: id(31),
        position: 1,
        status: "resolved",
        dueDate: "2026-01-01",
        payOnDate: "2025-12-31",
        paidDate: "2026-01-01",
        name: "Synthetic recorded event",
        description: null,
        amount: -75,
        budgetedAmount: 100,
        accountId: id(3),
        categoryId: id(4),
        transferToAccountId: null,
        accountSnapshot: {
          id: id(3),
          name: mixedHistory ? "Synthetic account" : "Recorded account",
          type: "checking",
          iconName: null,
        },
        categorySnapshot: {
          id: id(4),
          name: mixedHistory ? "Synthetic category" : "Recorded category",
          type: "expense",
          iconName: null,
          parent: null,
          paletteIndex: 3,
        },
        transferSnapshot: null,
        scheduleSnapshot: { id: id(31), flowId: id(11), amount: 100, timing },
        changeId: null,
        trackActuals: false,
        transactionIds: [],
      },
    ],
  });
  return data;
}
export function categoryForecast(dark = false, mixedHistory = false) {
  const data = categoryData(mixedHistory);
  const forecast = prepareReportForecast(
    { data, committed: [], pending: [] },
    { until: "2026-01-31", locale: "en-US", dark },
  );
  return forecast;
}
export function categoryFixture(dark = false, mixedHistory = false) {
  return prepareCategoryReport(categoryForecast(dark, mixedHistory), {
    range: { start: "2025-12-01", end: "2026-01-31" },
    locale: "en-US",
  });
}
