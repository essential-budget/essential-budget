import { imageServiceEnvironment } from "../image-handler-policy.js";
import {
  createImageCleanupHandler,
  unavailableImageHandler,
} from "../image-service-handlers.js";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};
let handler: (request: Request) => Promise<Response>;
try {
  const configuration = imageServiceEnvironment({
    url: Deno.env.get("SUPABASE_URL"),
    publishableKeys: Deno.env.get("SUPABASE_PUBLISHABLE_KEYS"),
    secretKeys: Deno.env.get("SUPABASE_SECRET_KEYS"),
  });
  handler = createImageCleanupHandler(configuration, {
    fetch,
    now: () => Date.now(),
  });
} catch {
  handler = (request) => unavailableImageHandler(request, "service");
}

Deno.serve(handler);
