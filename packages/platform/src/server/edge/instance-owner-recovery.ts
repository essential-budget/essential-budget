import {
  createHostedFunctionRuntimeHandler,
  hostedFunctionBuildFingerprint,
} from "../hosted-function-runtime-handler.js";
import { ownerRecoveryEnvironment } from "../instance-owner-recovery-policy.js";
import {
  createInstanceOwnerRecoveryHandler,
  unavailableInstanceOwnerRecoveryHandler,
} from "../instance-owner-recovery-handler.js";
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};
let handler: (request: Request) => Promise<Response>;
try {
  const configuration = ownerRecoveryEnvironment({
    url: Deno.env.get("SUPABASE_URL"),
    publishableKeys: Deno.env.get("SUPABASE_PUBLISHABLE_KEYS"),
  });
  handler = createInstanceOwnerRecoveryHandler(configuration, {
    fetch: (url, init) => fetch(url, init),
    now: () => Date.now(),
  });
  handler = createHostedFunctionRuntimeHandler(
    {
      service: "instance-owner-recovery",
      projectReference: configuration.projectReference,
      fingerprint: hostedFunctionBuildFingerprint,
      deploymentId: Deno.env.get("DENO_DEPLOYMENT_ID"),
      secretKeys: Deno.env.get("SUPABASE_SECRET_KEYS"),
    },
    handler,
  );
} catch {
  handler = unavailableInstanceOwnerRecoveryHandler;
}
Deno.serve(handler);
