import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { defineConfig, type UserConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { runtimeSchema, type Runtime } from "@essential-budget/platform";
// Node loads this file natively, with type stripping, when another workspace imports
// `@essential-budget/web/vite`, so relative imports name the real `.ts` file (D1935).
import { dependencyDocumentation } from "./dependency-documentation.ts";

export function frontendConfig(runtime: Runtime, outDir: string): UserConfig {
  const version: unknown = JSON.parse(
    readFileSync(new URL("./version.json", import.meta.url), "utf8"),
  );
  if (
    typeof version !== "object" ||
    version === null ||
    !("version" in version) ||
    typeof version.version !== "string"
  )
    throw new Error("Missing frontend version");
  return {
    root: fileURLToPath(new URL(".", import.meta.url)),
    // The recovery dependency is first loaded by a Worker. Discover it before
    // an operation starts, so cold development optimization cannot reload it.
    optimizeDeps: { include: ["@essential-budget/platform > age-encryption"] },
    plugins: [
      dependencyDocumentation(),
      react(),
      ...(runtime === "web"
        ? [
            VitePWA({
              strategies: "injectManifest",
              srcDir: "src",
              filename: "sw.ts",
              registerType: "prompt",
              injectRegister: false,
              injectManifest: {
                globPatterns: [
                  "**/*.{js,css,html,ico,png,svg,webmanifest,wasm}",
                  "image-decoder-notices.txt",
                  "grid-notices.txt",
                ],
                maximumFileSizeToCacheInBytes: 16 * 1024 * 1024,
              },
              manifest: {
                name: "Essential Budget",
                short_name: "Essential Budget",
                start_url: ".",
                display: "standalone",
                theme_color: "#17352b",
                background_color: "#ffffff",
                icons: [
                  {
                    src: "icon.svg",
                    sizes: "any",
                    type: "image/svg+xml",
                    purpose: "any",
                  },
                ],
              },
            }),
          ]
        : []),
    ],
    define: {
      "import.meta.env.VITE_APP_RUNTIME": JSON.stringify(
        runtimeSchema.parse(runtime),
      ),
      "import.meta.env.VITE_APP_VERSION": JSON.stringify(version.version),
    },
    worker: { plugins: () => [dependencyDocumentation()] },
    build: { outDir, emptyOutDir: true, sourcemap: false },
  };
}
export default defineConfig(
  frontendConfig("web", fileURLToPath(new URL("./dist", import.meta.url))),
);
