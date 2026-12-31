import {
  bootstrapSchema,
  connectionContextSchema,
  connectionSelectionSchema,
  sessionContextSchema,
  sameConnection,
  sameSession,
  nextConnectionGeneration,
  type ConnectionContext,
  type SessionContext,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { hasDataSlots, nextDataSlotCount } from "./data-policy.js";
import { interruptible } from "./async-request.js";

type ScopeState = {
  connection: Readonly<ConnectionContext>;
  session: Readonly<SessionContext> | null;
  controller: AbortController;
  activeDataCalls: number;
  slotWaiters: Set<() => void>;
};

/** Composition owns this lifetime. Context fields never grant database rights. */
export function createAdapterScope() {
  let generation = 0;
  let state: ScopeState | null = null;

  function invalidate(): void {
    const previous = state;
    state = null;
    previous?.controller.abort();
  }
  function advance(): void {
    invalidate();
    try {
      generation = nextConnectionGeneration(generation);
    } catch {
      throw platformError("capability_unavailable");
    }
  }
  function connection(expected: ConnectionContext): ScopeState {
    const parsed = connectionContextSchema.safeParse(expected);
    if (!parsed.success) throw platformError("invalid_input");
    if (!state || !sameConnection(parsed.data, state.connection))
      throw platformError("cancelled");
    return state;
  }

  return {
    select(input: unknown): Readonly<ConnectionContext> {
      const parsed = connectionSelectionSchema.safeParse(input);
      if (!parsed.success) throw platformError("invalid_input");
      advance();
      const selected = Object.freeze({ ...parsed.data, generation });
      state = {
        connection: selected,
        session: null,
        controller: new AbortController(),
        activeDataCalls: 0,
        slotWaiters: new Set(),
      };
      return selected;
    },
    clear(): void {
      advance();
    },
    bind(
      expected: ConnectionContext,
      input: unknown,
    ): Readonly<SessionContext> {
      const active = connection(expected);
      const parsed = bootstrapSchema.safeParse(input);
      if (!parsed.success || parsed.data.state !== "ready")
        throw platformError("invalid_input");
      if (parsed.data.mode !== active.connection.mode) {
        advance();
        throw platformError("capability_unavailable");
      }
      const session = Object.freeze(
        sessionContextSchema.parse({
          ...active.connection,
          instanceId: parsed.data.instanceId,
          userId: parsed.data.user.id,
        }),
      );
      if (active.session && !sameSession(session, active.session)) {
        advance();
        throw platformError("unauthenticated");
      }
      active.session = session;
      return session;
    },
    captureConnection(expected: ConnectionContext): { signal: AbortSignal } {
      return { signal: connection(expected).controller.signal };
    },
    acquireData(expected: ConnectionContext): { release(): void } {
      const active = connection(expected);
      active.activeDataCalls = nextDataSlotCount(active.activeDataCalls);
      let released = false;
      return {
        release(): void {
          if (released) return;
          released = true;
          active.activeDataCalls -= 1;
          for (const wake of [...active.slotWaiters]) wake();
        },
      };
    },
    /** Only a hint: a caller must start its reads in the same turn as this check. */
    hasDataSlots(expected: ConnectionContext, wanted: number): boolean {
      return hasDataSlots(connection(expected).activeDataCalls, wanted);
    },
    async dataSlotReleased(
      expected: ConnectionContext,
      signal: AbortSignal,
    ): Promise<void> {
      const active = connection(expected);
      let wake: () => void = () => {};
      const released = new Promise<void>((resolve) => {
        wake = resolve;
        active.slotWaiters.add(wake);
      });
      try {
        await interruptible(released, signal);
      } finally {
        active.slotWaiters.delete(wake);
      }
    },
    captureSession(expected: SessionContext): { signal: AbortSignal } {
      const parsed = sessionContextSchema.safeParse(expected);
      if (!parsed.success) throw platformError("invalid_input");
      const active = connection(
        connectionContextSchema.parse({
          connectionId: parsed.data.connectionId,
          generation: parsed.data.generation,
          mode: parsed.data.mode,
        }),
      );
      if (!active.session || !sameSession(parsed.data, active.session))
        throw platformError("cancelled");
      return { signal: active.controller.signal };
    },
  };
}
export type AdapterScope = ReturnType<typeof createAdapterScope>;
