import { z } from "zod";

export const observationSchema = z.object({
  startedMs: z.number().int().nonnegative().safe(),
  observedMs: z.number().int().nonnegative().safe(),
  contaminated: z.boolean(),
  paused: z.boolean(),
  healthy: z.boolean(),
  activityMs: z.array(z.number().int().nonnegative().safe()),
});

export const observationDurationMs = 10 * 24 * 60 * 60 * 1_000;
export const maximumActivityGapMs = 8 * 60 * 60 * 1_000;

/** A completed window is an observation, never a service availability guarantee. */
export function assessObservation(input: unknown) {
  const observation = observationSchema.parse(input);
  const { startedMs, observedMs, activityMs } = observation;
  if (observedMs < startedMs)
    throw new Error("Observation clock moved backward");
  if (activityMs.some((time) => time < startedMs || time > observedMs)) {
    throw new Error("Activity falls outside the observation");
  }
  if (observation.contaminated) return "invalid";
  if (observation.paused) return "paused";
  if (observedMs - startedMs < observationDurationMs) return "pending";
  if (!observation.healthy) return "inconclusive";

  const end = startedMs + observationDurationMs;
  const times = [
    startedMs,
    ...activityMs.filter((time) => time <= end).toSorted((a, b) => a - b),
    end,
  ];
  for (let index = 1; index < times.length; index++) {
    if (times[index]! - times[index - 1]! > maximumActivityGapMs) {
      return "inconclusive";
    }
  }
  return "observed-active";
}
