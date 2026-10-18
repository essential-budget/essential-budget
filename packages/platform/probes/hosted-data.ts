import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { uuidSchema } from "@essential-budget/core/primitives";
import { platformError } from "@essential-budget/core/errors";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter } from "../src/data-adapter.js";
import { createHostedDataTransport } from "../src/hosted-data-transport.js";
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
    })
    .parse(JSON.parse(readFileSync(0, "utf8")));
  const scope = createAdapterScope();
  const connection = scope.select({
    connectionId: randomUUID(),
    mode: "hosted",
  });
  const transport = createHostedDataTransport(
    {
      projectReference: input.projectReference,
      publishableKey: input.publishableKey,
      userId: input.userId,
    },
    {
      fetch: (url, init) => fetch(url, init),
      credentials: async () => ({
        userId: input.userId,
        accessToken: input.accessToken,
      }),
    },
  );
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
