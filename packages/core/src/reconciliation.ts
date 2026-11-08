import {
  changeEnvelopeSchema,
  resourceScopeSchema,
  type ChangeHint,
  type ResourceScope,
} from "./changes.js";
import { countSchema, DomainError } from "./primitives.js";

export interface ReconciliationState {
  readonly scope: Readonly<ResourceScope>;
  readonly appliedRevision: number;
  readonly highestRevision: number;
  readonly full: boolean;
  readonly changes: readonly Readonly<ChangeHint>[];
}
function freeze(state: ReconciliationState): ReconciliationState {
  return Object.freeze({
    ...state,
    scope: Object.freeze({ ...state.scope }),
    changes: Object.freeze(
      state.changes.map((change) => Object.freeze({ ...change })),
    ),
  });
}
export function initialReconciliation(
  scope: unknown,
  revision: unknown,
): ReconciliationState {
  const appliedRevision = countSchema.parse(revision);
  return freeze({
    scope: resourceScopeSchema.parse(scope),
    appliedRevision,
    highestRevision: appliedRevision,
    full: false,
    changes: [],
  });
}
export function privateChangeTopic(scope: ResourceScope): string {
  const parsed = resourceScopeSchema.parse(scope);
  return `eb:v1:${parsed.kind}:${parsed.id}`;
}

/** Hints never acknowledge writes or advance the fetched revision. */
export function queueReconciliation(
  state: ReconciliationState,
  input: unknown,
): ReconciliationState {
  const parsed = changeEnvelopeSchema.safeParse(input);
  if (!parsed.success) return freeze({ ...state, full: true });
  const { scope, changes } = parsed.data;
  if (scope.kind !== state.scope.kind || scope.id !== state.scope.id)
    return state;
  let highest = state.highestRevision;
  let full = state.full;
  const queued = new Map(
    state.changes.map((change) => [
      `${change.entityKind}:${change.entityId}`,
      change,
    ]),
  );
  // Transport delivery can reorder revisions within an envelope.
  for (const change of [...changes].sort(
    (left, right) => left.scopeRevision - right.scopeRevision,
  )) {
    if (change.scopeRevision <= state.appliedRevision) continue;
    if (change.scopeRevision > highest && change.scopeRevision - highest > 1)
      full = true;
    highest = Math.max(highest, change.scopeRevision);
    const key = `${change.entityKind}:${change.entityId}`;
    const previous = queued.get(key);
    if (
      !previous ||
      change.entityVersion > previous.entityVersion ||
      (change.entityVersion === previous.entityVersion &&
        (change.operation === "delete" ||
          (previous.operation !== "delete" &&
            change.scopeRevision > previous.scopeRevision)))
    )
      queued.set(key, change);
    if (queued.size > 200) {
      full = true;
      queued.clear();
    }
  }
  return freeze({
    ...state,
    highestRevision: highest,
    full,
    changes: [...queued.values()],
  });
}

/** Call only after a scoped authoritative read and its state update both succeed. */
export function advanceReconciliation(
  state: ReconciliationState,
  revision: unknown,
): ReconciliationState {
  const appliedRevision = countSchema.parse(revision);
  if (appliedRevision < state.appliedRevision)
    throw new DomainError("invalid_input");
  return freeze({
    ...state,
    appliedRevision,
    highestRevision: Math.max(state.highestRevision, appliedRevision),
    full: state.full && appliedRevision < state.highestRevision,
    changes: state.changes.filter(
      (change) => change.scopeRevision > appliedRevision,
    ),
  });
}
