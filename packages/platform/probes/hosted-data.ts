import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { z } from "zod";
import { uuidSchema } from "@essential-budget/core/primitives";
import { platformError } from "@essential-budget/core/errors";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
import { createNativeHostedDataTransport } from "../src/native-hosted-transport.js";
import { dataConformance } from "./data-conformance.js";

// The guarded controller supplies only its owned disposable project's user
// credentials over stdin. Default tests never load a credential handoff.
assert.deepEqual(process.argv.slice(2), ["--allow-hosted-validation"]);
try {
  const input = z
    .strictObject({
      projectReference: z.string().regex(/^[a-z]{20}$/),
      publishableKey: z.string(),
      userId: uuidSchema,
      accessToken: z.string(),
      stage: z.enum(["membership-required", "active", "revoked"]),
      transport: z.enum(["web", "native"]).default("web"),
    })
    .parse(JSON.parse(readFileSync(0, "utf8")));
  const scope = createAdapterScope();
  const connection = scope.select({
    connectionId: randomUUID(),
    mode: "hosted",
  });
  const configuration = {
    projectReference: input.projectReference,
    publishableKey: input.publishableKey,
    userId: input.userId,
  };
  const credentials = async () => ({
    userId: input.userId,
    accessToken: input.accessToken,
  });
  const transport =
    input.transport === "web"
      ? createHostedDataTransport(configuration, {
          fetch: (url, init) => fetch(url, init),
          credentials,
        })
      : createNativeHostedDataTransport(configuration, {
          credentials,
          callId: randomUUID,
          invoke: async (command, arguments_) =>
            new Promise((resolve, reject) => {
              assert.equal(command, "hosted_data_execute");
              const binary = process.env.ESSENTIAL_BUDGET_NATIVE_PROBE;
              assert(binary, "Native probe build artifact required");
              const child = execFile(
                binary,
                ["--allow-hosted-validation"],
                {
                  timeout: 35000,
                  maxBuffer: 16 * 1024 * 1024,
                  windowsHide: true,
                },
                (error, stdout) => {
                  if (error) {
                    reject(new Error("Native HTTP probe failed"));
                    return;
                  }
                  try {
                    const result = z
                      .discriminatedUnion("ok", [
                        z.strictObject({
                          ok: z.literal(true),
                          payload: z.string(),
                        }),
                        z.strictObject({
                          ok: z.literal(false),
                          error: z.unknown(),
                        }),
                      ])
                      .parse(JSON.parse(stdout));
                    if (result.ok) resolve(result.payload);
                    else reject(result.error);
                  } catch {
                    reject(new Error("Native HTTP probe response invalid"));
                  }
                },
              );
              child.stdin?.end(arguments_.payload);
            }),
        });
  const adapter = createDataAdapter({
    connection,
    scope,
    transport,
    timeoutMs: 30000,
  });
  if (input.stage === "revoked") {
    await assert.rejects(
      adapter.bootstrap(connection),
      platformError("unauthenticated"),
    );
    process.stdout.write(JSON.stringify({ stage: input.stage, passed: true }));
  } else {
    const bootstrap = await adapter.bootstrap(connection);
    if (input.stage === "membership-required") {
      assert.equal(bootstrap.state, input.stage);
      process.stdout.write(
        JSON.stringify({ stage: input.stage, passed: true }),
      );
    } else {
      const session = scope.bind(connection, bootstrap);
      const result = await dataConformance(adapter, session);
      scope.clear();
      await assert.rejects(
        adapter.bootstrap(connection),
        platformError("cancelled"),
      );
      process.stdout.write(
        JSON.stringify({ stage: input.stage, passed: true, ...result }),
      );
    }
  }
  scope.clear();
} catch {
  // Never emit raw HTTP diagnostics, tokens, instance identifiers or stack paths.
  process.stderr.write("Hosted data conformance failed\n");
  process.exitCode = 1;
}
