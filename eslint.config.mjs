import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/coverage/**", "**/dist/**", "**/target/**"] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["packages/feasibility/probes/authenticated-function.js"],
    languageOptions: {
      globals: {
        Deno: "readonly",
        Response: "readonly",
        fetch: "readonly",
        AbortSignal: "readonly",
      },
    },
  },
  {
    files: ["**/*.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
);
