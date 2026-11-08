import { expect, it } from "vitest";
import { transactionProgress } from "../src/transaction-progress.js";

it.each([
  [0, "income", "medium", "medium", "medium"],
  [0.5, "income", "medium", "medium", "medium"],
  [1, "income", "warning", "medium", "medium"],
  [99, "income", "warning", "medium", "medium"],
  [100, "income", "success", "success", "success"],
  [101, "income", "success", "success", "success"],
  [0, "expense", "medium", "medium", "medium"],
  [0.5, "expense", "medium", "medium", "medium"],
  [1, "expense", "success", "medium", "medium"],
  [99, "expense", "success", "medium", "medium"],
  [100, "expense", "warning", "medium", "warning"],
  [101, "expense", "danger", "danger", "danger"],
  [101, "transfer", "danger", "danger", "danger"],
] as const)(
  "retains %s percent %s progress and colors",
  (percent, direction, progressTone, progressTextTone, detailTextTone) => {
    expect(transactionProgress(percent * 100, 10_000, direction)).toEqual({
      progress: percent,
      progressTone,
      progressTextTone,
      detailTextTone,
      progressWidth: Math.min(100, percent),
    });
    expect(transactionProgress(percent * 100, -10_000, direction)).toEqual(
      transactionProgress(percent * 100, 10_000, direction),
    );
  },
);
it("keeps zero-planned progress finite and accepts the largest safe amounts", () => {
  expect(transactionProgress(25, 0, "expense")).toEqual({
    progress: 0,
    progressTone: "medium",
    progressTextTone: "medium",
    detailTextTone: "medium",
    progressWidth: 0,
  });
  expect(
    transactionProgress(
      Number.MAX_SAFE_INTEGER,
      Number.MAX_SAFE_INTEGER,
      "income",
    ),
  ).toEqual({
    progress: 100,
    progressTone: "success",
    progressTextTone: "success",
    detailTextTone: "success",
    progressWidth: 100,
  });
});
it.each([
  [-1, 100, "expense"],
  [0.5, 100, "income"],
  [Number.MAX_SAFE_INTEGER + 1, 1, "expense"],
  [1, NaN, "expense"],
  [1, Number.MAX_SAFE_INTEGER + 1, "income"],
  [1, 100, "unknown"],
])("refuses invalid progress input %j", (total, planned, direction) => {
  expect(() => transactionProgress(total, planned, direction)).toThrow();
});
