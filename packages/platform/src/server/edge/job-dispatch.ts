import {
  createHostedFunctionRuntimeHandler,
  hostedFunctionBuildFingerprint,
} from "../hosted-function-runtime-handler.js";
import { initializeImageValidator } from "../image-validation.js";
import { hostedServiceEnvironment } from "../hosted-service-policy.js";
import {
  createJobDispatchHandler,
  unavailableJobHandler,
} from "../job-service-handler.js";
declare const Deno: {
  env: { get(name: string): string | undefined };
  readFile(path: URL): Promise<Uint8Array<ArrayBuffer>>;
  serve(handler: (request: Request) => Promise<Response>): void;
};
let handler: (request: Request) => Promise<Response>;
try {
  const configuration = hostedServiceEnvironment({
    url: Deno.env.get("SUPABASE_URL"),
    publishableKeys: Deno.env.get("SUPABASE_PUBLISHABLE_KEYS"),
    secretKeys: Deno.env.get("SUPABASE_SECRET_KEYS"),
  });
  await initializeImageValidator(
    await Deno.readFile(
      new URL(import.meta.resolve("@imagemagick/magick-wasm/magick.wasm")),
    ),
  );
  handler = createJobDispatchHandler(configuration, {
    fetch,
    now: () => performance.now(),
    wallNow: () => Date.now(),
  });
  handler = createHostedFunctionRuntimeHandler(
    {
      service: "job-dispatch",
      projectReference: configuration.projectReference,
      fingerprint: hostedFunctionBuildFingerprint,
      deploymentId: Deno.env.get("DENO_DEPLOYMENT_ID"),
      secretKeys: Deno.env.get("SUPABASE_SECRET_KEYS"),
    },
    handler,
  );
} catch {
  handler = unavailableJobHandler;
}
Deno.serve(handler);
