import { hostedServiceEnvironment } from "../hosted-service-policy.js";
import {
  createJobDispatchHandler,
  unavailableJobHandler,
} from "../job-service-handler.js";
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
  handler = createJobDispatchHandler(configuration, {
    fetch,
    now: () => performance.now(),
  });
} catch {
  handler = unavailableJobHandler;
}
Deno.serve(handler);
