import {
  createHostedFunctionRuntimeHandler,
  hostedFunctionBuildFingerprint,
} from "../hosted-function-runtime-handler.js";
import { hostedServiceEnvironment } from "../hosted-service-policy.js";
import {
  createInstanceAdmissionHandler,
  unavailableInstanceAdmissionHandler,
} from "../instance-admission-handler.js";
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};
let handler: (request: Request) => Promise<Response>;
try {
  const configuration = hostedServiceEnvironment({
    url: Deno.env.get("SUPABASE_URL"),
    publishableKeys: Deno.env.get("SUPABASE_PUBLISHABLE_KEYS"),
    secretKeys: Deno.env.get("SUPABASE_SECRET_KEYS"),
  });
  handler = createInstanceAdmissionHandler(configuration, {
    fetch,
    now: () => Date.now(),
  });
  handler = createHostedFunctionRuntimeHandler(
    {
      service: "instance-admission",
      projectReference: configuration.projectReference,
      fingerprint: hostedFunctionBuildFingerprint,
      deploymentId: Deno.env.get("DENO_DEPLOYMENT_ID"),
      secretKeys: Deno.env.get("SUPABASE_SECRET_KEYS"),
    },
    handler,
  );
} catch {
  handler = unavailableInstanceAdmissionHandler;
}
Deno.serve(handler);
