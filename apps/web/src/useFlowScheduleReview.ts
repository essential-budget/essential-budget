import { useEffect, useMemo, useState } from "react";
import {
  flowFormTimingTargets,
  flowFormTimingReview,
  scheduleFormTiming,
  readFlowScheduleImpacts,
  refreshFinancialCollections,
  platformError,
  type BrowserSession,
  type FlowEntity,
  type FlowFormDraft,
  type FlowScheduleOverview,
  type ScheduleTimingImpact,
} from "@essential-budget/platform";

/** The mounted editor owns its informational snapshot and exact current proposal reads. */
export function useFlowScheduleReview({
  controller,
  baseline,
  draft,
  currency,
  locale,
  latestRevision,
  readOnly,
  suspended,
}: {
  controller: BrowserSession;
  baseline: Readonly<FlowEntity> | null;
  draft: FlowFormDraft;
  currency: string;
  locale: string;
  latestRevision: number;
  readOnly: boolean;
  suspended: boolean;
}) {
  const [epoch, setEpoch] = useState(0);
  const [overview, setOverview] = useState<{
    key: string;
    data: FlowScheduleOverview | null;
    error: unknown;
  } | null>(null);
  const [timing, setTiming] = useState<{
    key: string;
    data: ScheduleTimingImpact[] | null;
    error: unknown;
  } | null>(null);
  const proposals = draft.schedules.flatMap((schedule) =>
    schedule.id === null
      ? []
      : [
          {
            id: schedule.id,
            timing: scheduleFormTiming(
              schedule,
              currency,
              locale,
              draft.spansPeriod,
            ),
          },
        ],
  );
  const proposalKey = proposals.some((proposal) => proposal.timing === null)
    ? null
    : JSON.stringify(proposals);
  const targets = useMemo(
    () =>
      baseline && proposalKey !== null
        ? flowFormTimingTargets(baseline, JSON.parse(proposalKey))
        : null,
    [baseline, proposalKey],
  );
  const overviewKey = JSON.stringify([
    baseline?.budgetId,
    baseline?.id,
    baseline?.version,
    latestRevision,
    epoch,
  ]);
  const timingKey = JSON.stringify([overviewKey, targets]);
  useEffect(() => {
    if (!baseline || suspended) return;
    const owner = new AbortController();
    setOverview({ key: overviewKey, data: null, error: null });
    void refreshFinancialCollections(
      [
        {
          async refresh() {
            const ready = controller.ready();
            const result = await ready.data.readFlowScheduleOverview(
              ready.context,
              {
                budgetId: baseline.budgetId,
                flowId: baseline.id,
              },
              { signal: owner.signal },
            );
            if (owner.signal.aborted) return;
            if (
              result.flow.version !== baseline.version ||
              result.scopeRevision < latestRevision
            )
              throw platformError("version_conflict");
            setOverview({ key: overviewKey, data: result, error: null });
          },
        },
      ],
      owner.signal,
    ).catch((error: unknown) => {
      if (!owner.signal.aborted)
        setOverview({ key: overviewKey, data: null, error });
    });
    return () => owner.abort();
  }, [controller, baseline, overviewKey, latestRevision, suspended]);
  useEffect(() => {
    if (
      !baseline ||
      suspended ||
      readOnly ||
      proposalKey === null ||
      targets === null ||
      targets.length === 0
    )
      return;
    const owner = new AbortController();
    setTiming({ key: timingKey, data: null, error: null });
    void (async () => {
      const ready = controller.ready();
      const result = await readFlowScheduleImpacts(
        ready.data,
        ready.context,
        baseline,
        { removals: [], timings: targets },
        owner.signal,
      );
      if (owner.signal.aborted) return;
      const review = flowFormTimingReview(
        baseline,
        { schedules: JSON.parse(proposalKey) },
        result.timings,
      );
      if (
        review.state !== "ready" ||
        !review.review ||
        review.review.expectedScopeRevision < latestRevision
      )
        throw platformError("version_conflict");
      setTiming({ key: timingKey, data: result.timings, error: null });
    })().catch((error: unknown) => {
      if (!owner.signal.aborted)
        setTiming({ key: timingKey, data: null, error });
    });
    return () => owner.abort();
  }, [
    controller,
    baseline,
    targets,
    proposalKey,
    timingKey,
    latestRevision,
    readOnly,
    suspended,
  ]);
  const currentOverview = overview?.key === overviewKey ? overview : null;
  const currentTiming = timing?.key === timingKey ? timing : null;
  const needsTiming = !readOnly && targets !== null && targets.length > 0;
  return {
    overview: currentOverview?.data ?? null,
    overviewError: currentOverview?.error ?? null,
    overviewPending:
      baseline !== null && !currentOverview?.data && !currentOverview?.error,
    targets,
    timingImpacts: needsTiming ? (currentTiming?.data ?? []) : [],
    timingError: needsTiming ? (currentTiming?.error ?? null) : null,
    timingPending: needsTiming && !currentTiming?.data && !currentTiming?.error,
    retry: () => setEpoch((value) => value + 1),
  };
}
