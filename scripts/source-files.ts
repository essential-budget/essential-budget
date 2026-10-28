import { readdirSync } from "node:fs";
import { join } from "node:path";
const skipped = new Set([
  ".git",
  ".local",
  ".reports",
  ".turbo",
  "node_modules",
  "dist",
  "target",
  "coverage",
  "test-results",
  "playwright-report",
  "__pycache__",
]);
const generated = new Set([
  "packages/native-probe/src-tauri/gen",
  "packages/native-probe/src-tauri/resources",
  "apps/desktop/src-tauri/gen",
  "apps/desktop/src-tauri/resources",
]);
export function sourceFiles(directory = "."): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(directory, entry.name).replaceAll("\\", "/");
      if (entry.isDirectory())
        return skipped.has(entry.name) || generated.has(path)
          ? []
          : sourceFiles(path);
      return path.startsWith(".githooks/") ||
        /\.(?:[cm]?[jt]sx?|c|rs|py|swift|sh|ps1|sql)$/.test(entry.name)
        ? [path]
        : [];
    })
    .sort();
}
