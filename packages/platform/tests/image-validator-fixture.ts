import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initializeImageValidator } from "../src/server/image-validation.js";

export async function initializeImageTestValidator(): Promise<void> {
  const require = createRequire(import.meta.url);
  await initializeImageValidator(
    readFileSync(require.resolve("@imagemagick/magick-wasm/magick.wasm")),
  );
}
