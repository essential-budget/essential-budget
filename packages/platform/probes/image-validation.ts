import { IMAGE_MAX_BYTES } from "@essential-budget/core";
import {
  initializeImageValidator,
  validateImageBytes,
} from "../src/server/image-validation.js";

// Nonproduction runtime proof using the actual shared trusted decoder.
declare const Deno: {
  env: { get(name: string): string | undefined };
  readFile(path: URL): Promise<Uint8Array<ArrayBuffer>>;
  memoryUsage(): {
    rss: number;
    heapTotal: number;
    heapUsed: number;
    external: number;
  };
  serve(handler: (request: Request) => Promise<Response>): void;
};

await initializeImageValidator(
  await Deno.readFile(
    new URL(import.meta.resolve("@imagemagick/magick-wasm/magick.wasm")),
  ),
);
Deno.serve(async (request) => {
  if (request.method !== "POST")
    return new Response("Method required", { status: 405 });
  const authorization = request.headers.get("authorization");
  const origin = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_ANON_KEY");
  if (!authorization?.startsWith("Bearer "))
    return new Response("Unauthorized", { status: 401 });
  if (!origin || !/^https:\/\/[a-z]{20}\.supabase\.co$/.test(origin) || !key)
    return new Response("Unavailable", { status: 503 });
  try {
    const auth = await fetch(`${origin}/auth/v1/user`, {
      headers: { authorization, apikey: key },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!auth.ok) return new Response("Unauthorized", { status: 401 });
    const reader = request.body?.getReader();
    if (!reader) return new Response("Input required", { status: 400 });
    const bytes = new Uint8Array(IMAGE_MAX_BYTES);
    let used = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (used + chunk.value.byteLength > bytes.length)
          return new Response("Too large", { status: 413 });
        bytes.set(chunk.value, used);
        used += chunk.value.byteLength;
      }
    } finally {
      await reader.cancel();
    }
    const started = performance.now();
    const result = await validateImageBytes(
      bytes.subarray(0, used),
      request.headers.get("content-type") ?? "",
    );
    return Response.json({
      metadata: result.metadata,
      elapsedMs: performance.now() - started,
      memory: Deno.memoryUsage(),
    });
  } catch {
    return new Response("Invalid image", { status: 400 });
  }
});
