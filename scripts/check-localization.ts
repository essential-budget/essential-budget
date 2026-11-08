import { readFileSync } from "node:fs";
import { sourceFiles } from "./source-files.js";
import { uiStringIssues } from "./policy/ui-strings.js";

const issues: string[] = [];
for (const file of sourceFiles("apps/web/src").filter((file) =>
  file.endsWith(".tsx"),
)) {
  const source = readFileSync(file, "utf8");
  for (const offset of uiStringIssues(source))
    issues.push(
      `${file}:${source.slice(0, offset).split("\n").length}: untranslated UI literal`,
    );
}
if (issues.length) throw new Error(issues.join("\n"));
console.log("UI text and user-facing props use translation boundaries");
