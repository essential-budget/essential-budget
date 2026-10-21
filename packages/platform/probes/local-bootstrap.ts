/** Injected only by the opt-in packaged lifecycle fixture, never by application composition. */
import { platformErrorSchema } from "@essential-budget/core/errors";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { createNativeStartupProgress } from "../src/native-startup-progress.js";
import { createNativeDataTransport } from "../src/native-data-transport.js";

function createProbe(effects: {
  callId(): string;
  invoke(
    command: "data_execute" | "local_startup_progress",
    arguments_: { payload: string },
  ): Promise<unknown>;
}) {
  const scope = createAdapterScope();
  const connection = scope.select({
    connectionId: "019eea3b-04f0-7000-8000-000000000042",
    mode: "local",
  });
  const adapter = createDataAdapter({
    connection,
    scope,
    transport: createNativeDataTransport(effects),
  });
  const progress = createNativeStartupProgress({
    connection,
    scope,
    ...effects,
  });
  type Outcome =
    | { state: "pending" }
    | { state: "ready"; value: Awaited<ReturnType<typeof adapter.bootstrap>> }
    | { state: "failed"; code: string };
  const calls: { controller: AbortController; outcome: Outcome }[] = [];
  return {
    progress() {
      return progress.read(connection);
    },
    async unrelatedProgress() {
      const otherScope = createAdapterScope();
      otherScope.select({
        connectionId: connection.connectionId,
        mode: "local",
      });
      const other = otherScope.select({
        connectionId: connection.connectionId,
        mode: "local",
      });
      try {
        return await createNativeStartupProgress({
          connection: other,
          scope: otherScope,
          ...effects,
        }).read(other);
      } finally {
        otherScope.clear();
      }
    },
    start() {
      const call: (typeof calls)[number] = {
        controller: new AbortController(),
        outcome: { state: "pending" },
      };
      calls.push(call);
      void adapter
        .bootstrap(connection, { signal: call.controller.signal })
        .then(
          (value) => {
            call.outcome = { state: "ready", value };
          },
          (error: unknown) => {
            const parsed = platformErrorSchema.safeParse(error);
            call.outcome = {
              state: "failed",
              code: parsed.success ? parsed.data.code : "invalid_failure",
            };
          },
        );
      return calls.length - 1;
    },
    cancel(index: number) {
      calls[index]?.controller.abort();
    },
    read(index: number) {
      return calls[index]?.outcome;
    },
  };
}

Object.defineProperty(globalThis, "__EB_LOCAL_BOOTSTRAP_PROBE__", {
  value: createProbe,
});
