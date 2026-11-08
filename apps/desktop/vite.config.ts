import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { frontendConfig } from "@essential-budget/web/vite";
export default defineConfig(
  frontendConfig("desktop", fileURLToPath(new URL("./dist", import.meta.url))),
);
