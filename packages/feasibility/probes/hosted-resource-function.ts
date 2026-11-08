import { Buffer } from "node:buffer";
import {
  Encrypter,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import { z } from "zod";

// Nonproduction Edge fixture. Provider shutdown logs supply authoritative CPU
// and isolate memory observations; elapsed time is recorded separately.
declare const Deno: {
  env: { get(name: string): string | undefined };
  memoryUsage(): {
    rss: number;
    heapTotal: number;
    heapUsed: number;
    external: number;
  };
  serve(handler: (request: Request) => Promise<Response>): void;
};

const input = z.object({ mode: z.enum(["age4", "age8", "image2"]) }).strict();
Deno.serve(async (request) => {
  if (request.method !== "POST")
    return new Response("Method required", { status: 405 });
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer "))
    return new Response("Unauthorized", { status: 401 });
  const origin = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_ANON_KEY");
  if (!origin || !/^https:\/\/[a-z]{20}\.supabase\.co$/.test(origin) || !key)
    return new Response("Configuration unavailable", { status: 503 });
  try {
    const auth = await fetch(`${origin}/auth/v1/user`, {
      headers: { authorization, apikey: key },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!auth.ok) return new Response("Unauthorized", { status: 401 });
    const user = z.object({ id: z.uuid() }).safeParse(await auth.json());
    if (!user.success) return new Response("Unauthorized", { status: 401 });
    const reader = request.body?.getReader();
    if (!reader) return new Response("Input required", { status: 400 });
    const body = new Uint8Array(512);
    let used = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (used + chunk.value.byteLength > body.byteLength)
          return new Response("Input too large", { status: 413 });
        body.set(chunk.value, used);
        used += chunk.value.byteLength;
      }
    } finally {
      await reader.cancel();
    }
    const parsed = input.safeParse(
      JSON.parse(new TextDecoder().decode(body.subarray(0, used))),
    );
    if (!parsed.success)
      return new Response("Invalid fixture", { status: 400 });
    const mode = parsed.data.mode;
    const bytes =
      mode === "age4"
        ? 4 * 1024 * 1024
        : mode === "age8"
          ? 8 * 1024 * 1024
          : 2 * 1024 * 1024;
    const before = Deno.memoryUsage();
    const start = performance.now();
    let outputBytes = 0;
    if (mode === "image2") {
      const image = new Uint8Array(bytes).fill(90);
      const encoded = Buffer.from(image).toString("base64");
      outputBytes = encoded.length;
      if (!Buffer.from(encoded, "base64").equals(Buffer.from(image)))
        throw new Error("Synthetic image encoding mismatch");
    } else {
      const identity = await generateX25519Identity();
      const encrypter = new Encrypter();
      encrypter.addRecipient(await identityToRecipient(identity));
      let remaining = bytes;
      const plaintext = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (remaining === 0) return controller.close();
          const chunk = new Uint8Array(Math.min(65536, remaining)).fill(90);
          remaining -= chunk.byteLength;
          controller.enqueue(chunk);
        },
      });
      const ciphertext = await encrypter.encrypt(plaintext);
      for await (const chunk of ciphertext) outputBytes += chunk.byteLength;
      if (remaining !== 0 || outputBytes <= bytes || outputBytes > bytes + 8192)
        throw new Error("Synthetic encryption output mismatch");
    }
    const measurement = {
      mode,
      bytes,
      outputBytes,
      elapsedMs: performance.now() - start,
      before,
      after: Deno.memoryUsage(),
      executionId: Deno.env.get("SB_EXECUTION_ID"),
    };
    console.info(
      JSON.stringify({ fixture: "resource-measurement", ...measurement }),
    );
    return Response.json(measurement);
  } catch (error) {
    return new Response(
      error instanceof SyntaxError ? "Invalid JSON" : "Fixture failed",
      {
        status: error instanceof SyntaxError ? 400 : 500,
      },
    );
  }
});
