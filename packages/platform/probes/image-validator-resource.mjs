import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
/** Serve the exact installed decoder for isolated local browser recovery probes. */
export function loadImageValidatorResource() {
  return readFileSync(require.resolve("@imagemagick/magick-wasm/magick.wasm"));
}
