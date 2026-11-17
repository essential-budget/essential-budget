import {
  createHostedFunctionRuntimeHandler,
  hostedFunctionBuildFingerprint,
} from "../hosted-function-runtime-handler.js";
import { emailRuntimeEnvironment } from "../instance-email-configuration-policy.js";
import {
  createInstanceEmailConfigurationHandler,
  unavailableInstanceEmailConfigurationHandler,
} from "../instance-email-configuration-handler.js";
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};
let handler: (request: Request) => Promise<Response>;
try {
  const configuration = emailRuntimeEnvironment({
    service: {
      url: Deno.env.get("SUPABASE_URL"),
      publishableKeys: Deno.env.get("SUPABASE_PUBLISHABLE_KEYS"),
      secretKeys: Deno.env.get("SUPABASE_SECRET_KEYS"),
    },
    email: Deno.env.get("EB_INVITATION_EMAIL"),
  });
  handler = createInstanceEmailConfigurationHandler(configuration, {
    fetch,
    now: () => Date.now(),
  });
  handler = createHostedFunctionRuntimeHandler(
    {
      service: "instance-email-configuration",
      projectReference: configuration.service.projectReference,
      fingerprint: hostedFunctionBuildFingerprint,
      deploymentId: Deno.env.get("DENO_DEPLOYMENT_ID"),
      secretKeys: Deno.env.get("SUPABASE_SECRET_KEYS"),
    },
    handler,
  );
} catch {
  handler = unavailableInstanceEmailConfigurationHandler;
}
Deno.serve(handler);
