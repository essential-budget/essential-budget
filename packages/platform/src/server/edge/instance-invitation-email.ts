import { invitationEmailEnvironment } from "../instance-invitation-email-policy.js";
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
  const configuration = invitationEmailEnvironment({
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
} catch {
  handler = unavailableInstanceInvitationEmailHandler;
}
Deno.serve(handler);
