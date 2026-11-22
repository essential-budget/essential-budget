import {
  createHostedFunctionRuntimeHandler,
  hostedFunctionBuildFingerprint,
} from "../hosted-function-runtime-handler.js";
import { emailRuntimeEnvironment } from "../instance-email-configuration-policy.js";
import {
  createInstanceInvitationEmailHandler,
  unavailableInstanceInvitationEmailHandler,
} from "../instance-invitation-email-handler.js";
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
  handler = createInstanceInvitationEmailHandler(configuration, {
    fetch,
    now: () => Date.now(),
  });
  handler = createHostedFunctionRuntimeHandler(
    {
      service: "instance-invitation-email",
      projectReference: configuration.service.projectReference,
      fingerprint: hostedFunctionBuildFingerprint,
      deploymentId: Deno.env.get("DENO_DEPLOYMENT_ID"),
      secretKeys: Deno.env.get("SUPABASE_SECRET_KEYS"),
    },
    handler,
  );
} catch {
  handler = unavailableInstanceInvitationEmailHandler;
}
Deno.serve(handler);
