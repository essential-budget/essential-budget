import { readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import ts from "typescript";
import { z } from "zod";
import { dependencyIssues } from "./policy/dependencies.js";
import { serverImportAllowed } from "./policy/server-imports.js";
import { sourceFiles } from "./source-files.js";

const record = z.record(z.string(), z.string());
const manifestSchema = z.object({
  name: z.string(),
  dependencies: record.optional(),
  devDependencies: record.optional(),
  exports: z.record(z.string(), z.unknown()).optional(),
});
const policy = z
  .record(z.string(), z.array(z.string()))
  .parse(JSON.parse(readFileSync("workspace-policy.json", "utf8")));
const workspaces = ["apps", "packages"].flatMap((parent) =>
  readdirSync(parent).map((name) => {
    const directory = `${parent}/${name}`;
    const manifest = manifestSchema.parse(
      JSON.parse(readFileSync(`${directory}/package.json`, "utf8")),
    );
    return { directory, ...manifest };
  }),
);
const graph = workspaces.map((workspace) => ({
  name: workspace.name,
  allowed: policy[workspace.name] ?? [],
  dependencies: Object.keys({
    ...workspace.dependencies,
    ...workspace.devDependencies,
  }).filter((name) => name.startsWith("@essential-budget/")),
}));
const issues = dependencyIssues(graph);
for (const workspace of workspaces) {
  if (!(workspace.name in policy))
    issues.push(`Unreviewed workspace: ${workspace.name}`);
  const declared = { ...workspace.dependencies, ...workspace.devDependencies };
  for (const [name, version] of Object.entries(declared))
    if (name.startsWith("@essential-budget/") && version !== "workspace:*")
      issues.push(`Explicit workspace protocol required: ${name}`);
  const files = sourceFiles(workspace.directory).filter((name) =>
    /\.[cm]?[jt]sx?$/.test(name),
  );
  for (const file of files) {
    const tree = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const inspect = (node: ts.Node): void => {
      const specifier =
        ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
          ? node.moduleSpecifier
          : ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)
            ? node.argument.literal
            : ts.isCallExpression(node) &&
                (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                  (ts.isIdentifier(node.expression) &&
                    node.expression.text === "require"))
              ? node.arguments[0]
              : undefined;
      if (specifier && !ts.isStringLiteral(specifier))
        issues.push(`Nonliteral module import: ${file}`);
      if (specifier && ts.isStringLiteral(specifier)) {
        const value = specifier.text;
        const moduleTarget = value.startsWith(".")
          ? relative(process.cwd(), resolve(dirname(file), value)).replaceAll(
              "\\",
              "/",
            )
          : null;
        if (!serverImportAllowed(file, value, moduleTarget))
          issues.push(`Service implementation import forbidden: ${file}`);
        if (isAbsolute(value) || value.startsWith("file:"))
          issues.push(`Absolute module import: ${file}`);
        if (value.startsWith(".")) {
          const target = resolve(dirname(file), value);
          const fromWorkspace = relative(
            resolve(workspace.directory),
            target,
          ).replaceAll("\\", "/");
          if (
            fromWorkspace === ".." ||
            fromWorkspace.startsWith("../") ||
            isAbsolute(fromWorkspace)
          )
            issues.push(`Private cross-workspace import: ${file}`);
        } else if (value.startsWith("@essential-budget/")) {
          const parts = value.split("/");
          const name = parts.slice(0, 2).join("/");
          const subpath =
            parts.length === 2 ? "." : "./" + parts.slice(2).join("/");
          const target = workspaces.find(
            (candidate) => candidate.name === name,
          );
          if (
            !declared[name] ||
            !policy[workspace.name]?.includes(name) ||
            !target?.exports ||
            !(subpath in target.exports)
          )
            issues.push(`Undeclared/private package import: ${file}`);
        } else if (
          workspace.name === "@essential-budget/core" &&
          ![
            "zod",
            "decimal.js",
            "date-fns",
            "date-fns-tz",
            "@date-fns/utc",
          ].includes(value) &&
          !file.includes("/tests/")
        ) {
          issues.push(`Nonportable core import: ${file}`);
        }
      }
      ts.forEachChild(node, inspect);
    };
    inspect(tree);
  }
}
if (issues.length) throw new Error(issues.join("\n"));
console.log("Workspace directions, exports, declarations and cycles pass");
