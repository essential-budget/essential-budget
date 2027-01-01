import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { z } from "zod";
import {
  configIssues,
  coverageIssues,
  gateConfigSchema,
  gateUnits,
  manifestIssues,
  outputDirectory,
  reportIssues,
  requiredJobs,
  scriptSegments,
  scriptUnits,
  summaryIssues,
  workflowIssues,
} from "./policy/ci-gate.js";

// Bun parses YAML natively; the result is validated by the policy schemas.
declare const Bun: { YAML: { parse(input: string): unknown } };

const manifestPath = ".local/ci-gate/build-manifest.json";
const manifestSchema = z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/));

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

function loadConfig() {
  return gateConfigSchema.parse(readJson("scripts/ci-gate.json"));
}

function packageScripts() {
  return z
    .object({ scripts: z.record(z.string(), z.string()) })
    .parse(readJson("package.json")).scripts;
}

function fail(issues: readonly string[]): never {
  for (const issue of issues) console.error("CI gate: " + issue);
  process.exit(1);
}

function check() {
  const config = loadConfig();
  const scripts = packageScripts();
  const expected = scriptUnits("verify:foundation", scripts);
  const stages = Object.fromEntries(
    Object.entries(config.stages).map(([stage, commands]) => [
      stage,
      commands.flatMap((command) =>
        scriptSegments(command).flatMap((segment) =>
          gateUnits(segment, scripts),
        ),
      ),
    ]),
  );
  const workflow = Bun.YAML.parse(
    readFileSync(".github/workflows/validate.yml", "utf8"),
  );
  const issues = [
    ...configIssues(config),
    ...coverageIssues(expected, stages),
    ...workflowIssues(workflow, config),
  ];
  if (issues.length) fail(issues);
  console.log(
    `CI gate matches verify:foundation: ${expected.length} checks in ${Object.keys(stages).length} stages`,
  );
}

// The directories turbo declares as build outputs, for every workspace that builds.
function buildRoots(): string[] {
  const tasks = z
    .object({
      tasks: z.record(
        z.string(),
        z.object({ outputs: z.array(z.string()).optional() }).passthrough(),
      ),
    })
    .parse(readJson("turbo.json")).tasks;
  const outputs = (task: string) => {
    const declared = tasks[task]?.outputs;
    if (declared === undefined || declared.length === 0)
      throw new Error(`turbo.json declares no outputs for ${task}`);
    return declared.map(outputDirectory);
  };
  const roots: string[] = [];
  for (const parent of ["apps", "packages"])
    for (const name of readdirSync(parent).sort()) {
      const file = join(parent, name, "package.json");
      if (!existsSync(file)) continue;
      const manifest = z
        .object({ scripts: z.record(z.string(), z.string()).optional() })
        .parse(readJson(file));
      if (manifest.scripts?.build !== undefined)
        roots.push(
          ...outputs("build").map((dir) => `${parent}/${name}/${dir}`),
        );
    }
  roots.push(
    ...outputs("@essential-budget/platform#build:image-services").map(
      (dir) => `packages/platform/${dir}`,
    ),
  );
  return roots;
}

function digestTree(roots: readonly string[], requireAll: boolean) {
  const digests: Record<string, string> = {};
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile())
        digests[relative(".", path).replaceAll("\\", "/")] = createHash(
          "sha256",
        )
          .update(readFileSync(path))
          .digest("hex");
      else throw new Error(`Build output is not a regular file: ${path}`);
    }
  };
  for (const root of roots) {
    if (existsSync(root)) walk(root);
    else if (requireAll)
      throw new Error(`Build output ${root} was not produced`);
  }
  return digests;
}

function execute(command: string) {
  let ok = true;
  for (const segment of scriptSegments(command)) {
    const started = Date.now();
    console.log(`\n=== CI gate: ${segment.join(" ")}`);
    const result = spawnSync(segment[0]!, segment.slice(1), {
      stdio: "inherit",
    });
    const seconds = Math.round((Date.now() - started) / 1000);
    const passed = result.error === undefined && result.status === 0;
    console.log(
      `=== CI gate: ${passed ? "passed" : "FAILED"} in ${seconds} s: ${segment.join(" ")}`,
    );
    ok &&= passed;
    if (!passed) break;
  }
  return ok;
}

function compareBuild(moment: string) {
  const built = manifestSchema.parse(readJson(manifestPath));
  const issues = manifestIssues(built, digestTree(buildRoots(), false));
  if (issues.length) fail(issues.map((issue) => `${moment}: ${issue}`));
  console.log(
    `CI gate: ${moment}, ${Object.keys(built).length} built files match the build stage`,
  );
}

function run(stage: string) {
  const config = loadConfig();
  const commands = config.stages[stage];
  if (commands === undefined) fail([`Unknown stage ${stage}`]);
  const build = config.stages[config.buildStage]!;
  if (stage === config.buildStage) {
    const ok = commands.every(execute);
    if (!ok) process.exit(1);
    const digests = digestTree(buildRoots(), true);
    mkdirSync(".local/ci-gate", { recursive: true });
    writeFileSync(manifestPath, JSON.stringify(digests, null, 2) + "\n");
    console.log(
      `CI gate: build manifest lists ${Object.keys(digests).length} files`,
    );
    return;
  }
  if (!existsSync(manifestPath))
    fail(["The build stage's manifest was not downloaded"]);
  // Restore the build stage's output from its turbo cache, then prove it is the same.
  if (!build.every(execute))
    fail(["Restoring the build stage's output failed"]);
  compareBuild("before the stage");
  // Every command runs, so one failure does not hide the next.
  const results = commands.map(execute);
  compareBuild("after the stage");
  const expected = config.reports[stage];
  if (expected !== undefined) {
    const present = existsSync(".reports") ? readdirSync(".reports") : [];
    const issues = reportIssues(expected, present);
    if (issues.length) fail(issues);
  }
  if (!results.every(Boolean)) fail([`Stage ${stage} failed`]);
}

function reports() {
  const config = loadConfig();
  const present = existsSync(".reports") ? readdirSync(".reports").sort() : [];
  const issues = reportIssues(Object.values(config.reports).flat(), present);
  if (issues.length) fail(issues);
  console.log(`CI gate: coverage reports complete: ${present.join(", ")}`);
}

function summary() {
  const config = loadConfig();
  const raw = process.env.GATE_NEEDS;
  if (raw === undefined) fail(["GATE_NEEDS is not set"]);
  const issues = summaryIssues(JSON.parse(raw), requiredJobs(config));
  if (issues.length) fail(issues);
  console.log(
    `CI gate: all ${requiredJobs(config).length} gate jobs succeeded`,
  );
}

const [command, argument] = process.argv.slice(2);
if (command === "check") {
  // A command the policy cannot read is a guard failure, reported like the others.
  try {
    check();
  } catch (error) {
    fail([error instanceof Error ? error.message : String(error)]);
  }
} else if (command === "run" && argument !== undefined) run(argument);
else if (command === "reports") reports();
else if (command === "summary") summary();
else fail(["Usage: ci-gate.ts check | run <stage> | reports | summary"]);
