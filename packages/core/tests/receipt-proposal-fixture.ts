import type { ReceiptProposal } from "../src/receipt-proposal.js";
export const proposalId = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
export function receiptProposalFixture(): ReceiptProposal {
  const basis = {
    receipts: 2,
    firstDate: "2024-01-01",
    lastDate: "2024-02-29",
    coveredPeriods: 2,
    periodTotals: [123, 456],
    observedTotal: 579,
  };
  return {
    newCategories: [
      {
        ref: 1,
        name: "Synthetic parent",
        parentCategoryId: null,
        parentRef: null,
      },
      { ref: 2, name: "Synthetic child", parentCategoryId: null, parentRef: 1 },
      {
        ref: 3,
        name: "Synthetic attached",
        parentCategoryId: proposalId(10),
        parentRef: null,
      },
    ],
    flows: [
      {
        ref: 1,
        name: "  Synthetic preserved  ",
        categoryId: null,
        newCategoryRef: 2,
        cadence: "monthly",
        amountBasis: "variable",
        amount: 123,
        basis: { ...basis, periodTotals: [...basis.periodTotals] },
        history: { backdatedEvents: 2, resolvedPeriods: 1 },
      },
      {
        ref: 2,
        name: "Synthetic fixed",
        categoryId: proposalId(10),
        newCategoryRef: null,
        cadence: "yearly",
        amountBasis: "fixed",
        amount: 999,
        basis: {
          receipts: 0,
          firstDate: null,
          lastDate: null,
          coveredPeriods: 0,
          periodTotals: [],
          observedTotal: 0,
        },
        history: { backdatedEvents: 0, resolvedPeriods: 0 },
      },
    ],
    rules: [
      {
        kind: "merchant",
        key: "synthetic-key",
        name: "Synthetic existing route",
        existingFlowId: proposalId(20),
        newFlowRef: null,
      },
      {
        kind: "product",
        key: "synthetic-key",
        name: "Synthetic proposed route",
        existingFlowId: null,
        newFlowRef: 1,
      },
      {
        kind: "merchant",
        key: "ignored-key",
        name: "Synthetic ignored",
        existingFlowId: null,
        newFlowRef: null,
      },
    ],
    update: {
      amountRevisions: [
        {
          flowId: proposalId(20),
          flowName: "Synthetic old flow",
          categoryId: proposalId(10),
          categoryName: "Synthetic old category",
          scheduleId: proposalId(30),
          cadence: "weekly",
          currentAmount: 1,
          proposedAmount: 2,
          basis: { ...basis, periodTotals: [...basis.periodTotals] },
        },
      ],
      obsoleteFlows: [
        {
          flowId: proposalId(21),
          flowName: "Synthetic removed flow",
          categoryId: proposalId(11),
          categoryName: "Synthetic removed category",
          scheduleId: proposalId(31),
          cadence: "quarterly",
          currentAmount: 999,
          lastReceiptDate: "2024-02-29",
          quietPeriods: 3,
        },
      ],
    },
  };
}
export const emptyReceiptProposal = () => ({
  newCategories: [],
  flows: [],
  rules: [],
  update: { amountRevisions: [], obsoleteFlows: [] },
});

export const invalidReceiptProposals: Array<
  [string, (value: ReceiptProposal) => void]
> = [
  [
    "duplicate category references",
    (v) => {
      v.newCategories[1]!.ref = 1;
    },
  ],
  [
    "duplicate flow references",
    (v) => {
      v.flows[1]!.ref = 1;
    },
  ],
  [
    "two parent targets",
    (v) => {
      v.newCategories[1]!.parentCategoryId = proposalId(10);
    },
  ],
  [
    "missing proposed parent",
    (v) => {
      v.newCategories[1]!.parentRef = 99;
    },
  ],
  [
    "parent already attached to a resource",
    (v) => {
      v.newCategories[1]!.parentRef = 3;
    },
  ],
  [
    "parent already attached to a proposed parent",
    (v) => {
      v.newCategories[2]!.parentCategoryId = null;
      v.newCategories[2]!.parentRef = 2;
    },
  ],
  [
    "self parent",
    (v) => {
      v.newCategories[0]!.parentRef = 1;
    },
  ],
  [
    "missing flow category",
    (v) => {
      v.flows[0]!.newCategoryRef = null;
    },
  ],
  [
    "two flow category targets",
    (v) => {
      v.flows[0]!.categoryId = proposalId(10);
    },
  ],
  [
    "unknown proposed category",
    (v) => {
      v.flows[0]!.newCategoryRef = 99;
    },
  ],
  [
    "duplicate rule",
    (v) => {
      v.rules.push({ ...v.rules[0]! });
    },
  ],
  [
    "two rule targets",
    (v) => {
      v.rules[0]!.newFlowRef = 1;
    },
  ],
  [
    "unknown proposed flow",
    (v) => {
      v.rules[1]!.newFlowRef = 99;
    },
  ],
  [
    "duplicate amount revision",
    (v) => {
      v.update.amountRevisions.push({ ...v.update.amountRevisions[0]! });
    },
  ],
  [
    "duplicate obsolete schedule",
    (v) => {
      v.update.obsoleteFlows.push({ ...v.update.obsoleteFlows[0]! });
    },
  ],
  [
    "simultaneous revise and remove",
    (v) => {
      v.update.obsoleteFlows[0]!.flowId = v.update.amountRevisions[0]!.flowId;
      v.update.obsoleteFlows[0]!.scheduleId =
        v.update.amountRevisions[0]!.scheduleId;
    },
  ],
  [
    "date evidence without receipts",
    (v) => {
      v.flows[1]!.basis.firstDate = "2024-01-01";
    },
  ],
  [
    "only an end date without receipts",
    (v) => {
      v.flows[1]!.basis.lastDate = "2024-01-01";
    },
  ],
  [
    "missing first evidence date",
    (v) => {
      v.flows[0]!.basis.firstDate = null;
    },
  ],
  [
    "missing last evidence date",
    (v) => {
      v.flows[0]!.basis.lastDate = null;
    },
  ],
  [
    "reversed evidence dates",
    (v) => {
      v.flows[0]!.basis.firstDate = "2024-03-01";
    },
  ],
  [
    "unsafe period aggregate",
    (v) => {
      v.flows[0]!.basis.periodTotals = [Number.MAX_SAFE_INTEGER, 1];
    },
  ],
  [
    "invalid date",
    (v) => {
      v.flows[0]!.basis.firstDate = "2024-02-30";
    },
  ],
  [
    "fractional minor units",
    (v) => {
      v.flows[0]!.amount = 0.1;
    },
  ],
  [
    "unsafe minor units",
    (v) => {
      v.update.amountRevisions[0]!.proposedAmount = Number.MAX_SAFE_INTEGER + 1;
    },
  ],
  [
    "invalid label",
    (v) => {
      v.newCategories[0]!.name = "   ";
    },
  ],
  [
    "invalid database text",
    (v) => {
      v.flows[0]!.name = "synthetic\0";
    },
  ],
  [
    "unbound resource identity",
    (v) => {
      v.rules[0]!.existingFlowId = "invalid";
    },
  ],
  [
    "excessive evidence window",
    (v) => {
      v.flows[0]!.basis.periodTotals = [1, 2, 3, 4];
    },
  ],
  [
    "excessive backdate preview",
    (v) => {
      v.flows[0]!.history.backdatedEvents = 4;
    },
  ],
];
