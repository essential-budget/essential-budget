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
} catch {
  handler = unavailableInstanceEmailConfigurationHandler;
}
Deno.serve(handler);
