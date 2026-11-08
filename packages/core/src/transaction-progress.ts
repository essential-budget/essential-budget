import { z } from "zod";
import { minorUnitsSchema, nonnegativeMinorUnitsSchema } from "./primitives.js";

/** Shared retained progress colors and unclamped percentage for Planner and its editor. */
export function transactionProgress(
  totalInput: unknown,
  plannedInput: unknown,
  directionInput: unknown,
) {
  const total = nonnegativeMinorUnitsSchema.parse(totalInput);
  const planned = minorUnitsSchema.parse(plannedInput);
  const direction = z
    .enum(["income", "expense", "transfer"])
    .parse(directionInput);
  const progress = planned === 0 ? 0 : (total / Math.abs(planned)) * 100;
  const progressTone =
    direction === "income"
      ? progress >= 100
        ? "success"
        : progress >= 1
          ? "warning"
          : "medium"
      : progress > 100
        ? "danger"
        : progress === 100
          ? "warning"
          : progress >= 1
            ? "success"
            : "medium";
  const progressTextTone =
    direction === "income"
      ? progress >= 100
        ? "success"
        : "medium"
      : progress > 100
        ? "danger"
        : "medium";
  return {
    progress,
    progressTone,
    progressTextTone,
    detailTextTone:
      direction !== "income" && progress === 100 ? "warning" : progressTextTone,
    progressWidth: Math.min(100, progress),
  };
}
