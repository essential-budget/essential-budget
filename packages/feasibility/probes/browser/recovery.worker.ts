import { Decrypter, Encrypter, generateX25519Identity } from "age-encryption";
import { z } from "zod";

const request = z.object({
  mode: z.enum(["derive", "allocation", "crash", "timeout"]),
});
self.addEventListener("message", async (event: MessageEvent<unknown>) => {
  const parsed = request.safeParse(event.data);
  if (!parsed.success) return self.postMessage({ status: "derivation-failed" });
  const { mode } = parsed.data;
  if (mode === "crash") {
    // Unhandled worker error is a separate boundary from a rejected allocation.
    setTimeout(() => {
      throw new Error("Synthetic worker failure");
    }, 0);
    return;
  }
  if (mode === "timeout") return;
  try {
    if (mode === "allocation") {
      // Deterministic engine allocation refusal, not evidence of physical OOM.
      const buffer = new ArrayBuffer(Number.MAX_SAFE_INTEGER);
      throw new Error("Expected allocation refusal: " + buffer.byteLength);
    }
    const started = performance.now();
    const identity = await generateX25519Identity();
    const passphrase =
      "synthetic fixture recovery phrase with no application data";
    const encrypter = new Encrypter();
    encrypter.setPassphrase(passphrase);
    const encrypted = await encrypter.encrypt(identity + "\n");
    if (
      !/-> scrypt \S+ 18\n/.test(
        new TextDecoder().decode(encrypted.subarray(0, 100)),
      )
    ) {
      throw new Error("Unexpected identity work factor");
    }
    const decrypter = new Decrypter();
    decrypter.addPassphrase(passphrase);
    if ((await decrypter.decrypt(encrypted, "text")).trim() !== identity) {
      throw new Error("Identity did not round trip");
    }
    self.postMessage({
      status: "complete",
      durationMs: Math.round(performance.now() - started),
      encryptedIdentityBytes: encrypted.byteLength,
      workFactor: 18,
    });
  } catch (error) {
    self.postMessage({
      status:
        error instanceof RangeError
          ? "allocation-refused"
          : "derivation-failed",
    });
  }
});
self.postMessage({ status: "ready" });
