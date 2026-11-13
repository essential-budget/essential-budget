import { readFileSync } from "node:fs";
import type { Plugin } from "vite";
import {
  dependencyDocumentationSchema,
  prepareDependencyDocumentation,
} from "./build/dependency-documentation.js";

/** Keep reviewed upstream links portable without weakening artifact privacy. */
export function dependencyDocumentation(): Plugin {
  const reviews = dependencyDocumentationSchema.parse(
    JSON.parse(
      readFileSync(
        new URL("../../config/dependency-documentation.json", import.meta.url),
        "utf8",
      ),
    ),
  );
  return {
    name: "dependency-documentation",
    enforce: "pre",
    transform(source, id) {
      const code = prepareDependencyDocumentation(id, source, reviews);
      return code === null ? null : { code, map: null };
    },
  };
}
