import { z } from "zod";

// CI runs the local gate as parallel stages. These rules keep the stages and
// `verify:foundation` the same set of checks, so splitting the gate cannot drop
// a check, hide a failure behind a skipped job, or lose a coverage report.

/** One check the gate runs: a turbo task or a root script, possibly sharded. */
export type GateUnit = {
  key: string;
  shard?: { index: number; total: number };
};

const stageNameSchema = z.string().regex(/^[a-z][a-z0-9-]*$/);
export const gateConfigSchema = z
  .object({
    stages: z.record(stageNameSchema, z.array(z.string().min(1)).min(1)),
    reports: z.record(
      stageNameSchema,
      z.array(z.string().regex(/^[a-z0-9-]+\.json$/)).min(1),
    ),
    buildStage: stageNameSchema,
    coverageJob: stageNameSchema,
    summaryJob: stageNameSchema,
    fullGateJob: stageNameSchema,
  })
  .strict();
export type GateConfig = z.infer<typeof gateConfigSchema>;

const flagPattern = /^--(concurrency|continue)=[a-z0-9-]+$/;
const shardPattern = /^--shard=([1-9]\d*)\/([1-9]\d*)$/;

/** Splits a script into its `&&` segments and refuses any other shell syntax. */
export function scriptSegments(script: string): string[][] {
  if (/[|;&<>`$()\\'"]/.test(script.replaceAll("&&", " ")))
    throw new Error(`Unsupported shell syntax in gate script: ${script}`);
  const segments = script
    .split("&&")
    .map((segment) => segment.trim().split(/\s+/).filter(Boolean));
  if (segments.some((segment) => segment.length === 0))
    throw new Error(`Empty segment in gate script: ${script}`);
  return segments;
}

function delegates(segment: readonly string[]) {
  return (
    (segment[0] === "bun" && segment[1] === "run") ||
    (segment[0] === "node" && segment[1] === "scripts/run-local.mjs")
  );
}

function localTasks(rest: readonly string[]): GateUnit[] {
  const split = rest.indexOf("--");
  const head = split < 0 ? rest : rest.slice(0, split);
  const passed = split < 0 ? [] : rest.slice(split + 1);
  const tasks = head.filter((token) => !token.startsWith("--"));
  const flags = head.filter((token) => token.startsWith("--"));
  const refused = flags.find((flag) => !flagPattern.test(flag));
  if (refused !== undefined)
    throw new Error(`Gate flag would change what runs: ${refused}`);
  if (tasks.length === 0) throw new Error("Local gate segment names no task");
  if (passed.length === 0)
    return tasks.map((task) => ({ key: `task ${task}` }));
  const match = passed.length === 1 ? shardPattern.exec(passed[0]!) : null;
  if (match === null || tasks.length !== 1)
    throw new Error(`Only one task may be sharded: ${rest.join(" ")}`);
  const index = Number(match[1]);
  const total = Number(match[2]);
  if (index > total) throw new Error(`Shard out of range: ${passed[0]}`);
  return [{ key: `task ${tasks[0]}`, shard: { index, total } }];
}

/**
 * Lists the checks one segment runs. `bun run <script>` expands a script that
 * delegates to other gate commands; any other script is one check by its name.
 */
export function gateUnits(
  segment: readonly string[],
  scripts: Readonly<Record<string, string>>,
  trail: readonly string[] = [],
): GateUnit[] {
  if (segment[0] === "node" && segment[1] === "scripts/run-local.mjs")
    return localTasks(segment.slice(2));
  if (segment[0] !== "bun" || segment[1] !== "run" || segment.length !== 3)
    throw new Error(`Unrecognized gate segment: ${segment.join(" ")}`);
  const name = segment[2]!;
  if (trail.includes(name)) throw new Error(`Gate script cycle: ${name}`);
  const script = scripts[name];
  if (script === undefined) throw new Error(`Unknown gate script: ${name}`);
  const inner = scriptSegments(script);
  if (!inner.some(delegates)) return [{ key: `script ${name}` }];
  return inner.flatMap((part) => gateUnits(part, scripts, [...trail, name]));
}

/** Every check `script` runs, in order. */
export function scriptUnits(
  name: string,
  scripts: Readonly<Record<string, string>>,
): GateUnit[] {
  return gateUnits(["bun", "run", name], scripts);
}

/**
 * Names each way the stages differ from the expected checks: a check missing
 * from CI, one CI runs that the local gate does not, one run twice, or a
 * sharded check whose shards do not cover it exactly once.
 */
export function coverageIssues(
  expected: readonly GateUnit[],
  stages: Readonly<Record<string, readonly GateUnit[]>>,
): string[] {
  const issues: string[] = [];
  if (expected.length === 0) issues.push("The local gate lists no checks");
  if (Object.keys(stages).length === 0) issues.push("CI lists no stages");
  const wanted = new Set<string>();
  for (const unit of expected) {
    if (unit.shard !== undefined)
      issues.push(`The local gate shards ${unit.key}`);
    if (wanted.has(unit.key))
      issues.push(`The local gate runs ${unit.key} twice`);
    wanted.add(unit.key);
  }
  const runs = new Map<string, { stage: string; unit: GateUnit }[]>();
  for (const [stage, units] of Object.entries(stages))
    for (const unit of units)
      runs.set(unit.key, [...(runs.get(unit.key) ?? []), { stage, unit }]);
  for (const key of wanted)
    if (!runs.has(key)) issues.push(`CI does not run ${key}`);
  for (const [key, entries] of runs) {
    if (!wanted.has(key))
      issues.push(`CI runs ${key}, which the local gate does not`);
    const shards = entries.flatMap(({ unit }) =>
      unit.shard === undefined ? [] : [unit.shard],
    );
    if (shards.length === 0) {
      if (entries.length > 1)
        issues.push(`CI runs ${key} ${entries.length} times`);
      continue;
    }
    const total = shards[0]!.total;
    const indexes = shards.map((shard) => shard.index).sort((a, b) => a - b);
    const exact =
      shards.length === entries.length &&
      shards.every((shard) => shard.total === total) &&
      indexes.length === total &&
      indexes.every((index, position) => index === position + 1);
    if (!exact) issues.push(`CI shards of ${key} do not cover it exactly once`);
  }
  return issues;
}

const stepSchema = z
  .object({ run: z.string().optional(), uses: z.string().optional() })
  .passthrough();
const jobSchema = z
  .object({
    needs: z.union([z.string(), z.array(z.string())]).optional(),
    if: z.string().optional(),
    steps: z.array(stepSchema).min(1),
  })
  .passthrough();
const workflowSchema = z
  .object({ jobs: z.record(z.string(), jobSchema) })
  .passthrough();

function stepRuns(job: z.infer<typeof jobSchema>) {
  return job.steps.flatMap((step) =>
    step.run === undefined
      ? []
      : step.run.split("\n").map((line) => line.trim()),
  );
}

/** Checks that the configuration's named stages and jobs refer to each other. */
export function configIssues(config: GateConfig): string[] {
  const stages = new Set(Object.keys(config.stages));
  const issues: string[] = [];
  if (!stages.has(config.buildStage))
    issues.push(`Build stage ${config.buildStage} is not a stage`);
  for (const stage of Object.keys(config.reports))
    if (!stages.has(stage))
      issues.push(`Reports name ${stage}, which is not a stage`);
  const jobs = [config.coverageJob, config.summaryJob, config.fullGateJob];
  for (const job of jobs)
    if (stages.has(job))
      issues.push(`Job ${job} must not share a stage's name`);
  if (new Set(jobs).size !== jobs.length)
    issues.push("The coverage, summary and full gate jobs need distinct names");
  return issues;
}

/** The jobs whose results the summary job must see succeed. */
export function requiredJobs(config: GateConfig): string[] {
  return [...Object.keys(config.stages), config.coverageJob];
}

/**
 * Checks the workflow's shape: each stage runs in the job named after it and
 * nowhere else, the summary job always runs and needs every gate job, and the
 * single-command gate stays available on request.
 */
export function workflowIssues(
  workflow: unknown,
  config: GateConfig,
): string[] {
  const parsed = workflowSchema.safeParse(workflow);
  if (!parsed.success) return ["The workflow does not have the expected shape"];
  const jobs = parsed.data.jobs;
  const issues: string[] = [];
  const stageRun = /^bun scripts\/ci-gate\.ts run (\S+)$/;
  for (const [id, job] of Object.entries(jobs))
    for (const line of stepRuns(job)) {
      const match = stageRun.exec(line);
      if (match === null) continue;
      if (match[1] !== id)
        issues.push(
          `Job ${id} runs stage ${match[1]}; a stage runs only in its own job`,
        );
      else if (config.stages[id] === undefined)
        issues.push(`Job ${id} runs a stage the gate does not define`);
    }
  for (const stage of Object.keys(config.stages)) {
    const job = jobs[stage];
    if (
      job === undefined ||
      !stepRuns(job).includes(`bun scripts/ci-gate.ts run ${stage}`)
    )
      issues.push(`No job runs stage ${stage}`);
  }
  const coverage = jobs[config.coverageJob];
  if (
    coverage === undefined ||
    !stepRuns(coverage).includes("bun scripts/ci-gate.ts reports")
  )
    issues.push(
      `Job ${config.coverageJob} does not check the coverage reports`,
    );
  const summary = jobs[config.summaryJob];
  if (summary === undefined)
    issues.push(`Summary job ${config.summaryJob} is missing`);
  else {
    if (
      summary.if === undefined ||
      !/^(\$\{\{\s*)?always\(\)(\s*\}\})?$/.test(summary.if.trim())
    )
      issues.push(
        `Summary job ${config.summaryJob} must run even when a gate job fails`,
      );
    const needs = new Set(
      summary.needs === undefined ? [] : [summary.needs].flat(),
    );
    for (const job of requiredJobs(config))
      if (!needs.has(job)) issues.push(`Summary job does not need ${job}`);
    if (!stepRuns(summary).includes("bun scripts/ci-gate.ts summary"))
      issues.push(
        `Summary job ${config.summaryJob} does not evaluate the gate results`,
      );
  }
  const full = jobs[config.fullGateJob];
  if (
    full === undefined ||
    !stepRuns(full).includes("bun run verify:foundation")
  )
    issues.push(
      `Job ${config.fullGateJob} does not run the single-command gate`,
    );
  return issues;
}

const needsSchema = z.record(
  z.string(),
  z.object({ result: z.string() }).passthrough(),
);

/** A gate job that did not succeed, or was not reported, fails the summary. */
export function summaryIssues(
  needs: unknown,
  required: readonly string[],
): string[] {
  const parsed = needsSchema.safeParse(needs);
  if (!parsed.success)
    return ["The job results do not have the expected shape"];
  if (required.length === 0) return ["No gate jobs are required"];
  return required.flatMap((job) => {
    const result = parsed.data[job]?.result;
    if (result === undefined) return [`Job ${job} was not reported`];
    return result === "success" ? [] : [`Job ${job} ended ${result}`];
  });
}

/** Names each report a stage should have produced that is absent or unexpected. */
export function reportIssues(
  expected: readonly string[],
  present: readonly string[],
): string[] {
  if (expected.length === 0) return ["No coverage reports are expected"];
  const have = new Set(present);
  const want = new Set(expected);
  return [
    ...expected
      .filter((name) => !have.has(name))
      .map((name) => `Coverage report ${name} is missing`),
    ...present
      .filter((name) => !want.has(name))
      .map((name) => `Unexpected coverage report ${name}`),
  ];
}

/** Compares two path-to-digest manifests of the built output. */
export function manifestIssues(
  built: Readonly<Record<string, string>>,
  current: Readonly<Record<string, string>>,
): string[] {
  if (Object.keys(built).length === 0)
    return ["The build manifest lists no files"];
  const issues: string[] = [];
  for (const [path, digest] of Object.entries(built)) {
    const now = current[path];
    if (now === undefined) issues.push(`Built file ${path} is missing`);
    else if (now !== digest)
      issues.push(`Built file ${path} differs from the build stage`);
  }
  for (const path of Object.keys(current))
    if (built[path] === undefined)
      issues.push(`File ${path} was not built by the build stage`);
  return issues;
}

/** Turns turbo `outputs` globs like `dist/**` into the directory they cover. */
export function outputDirectory(glob: string): string {
  const directory = /^([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*)\/\*\*$/.exec(
    glob,
  )?.[1];
  if (
    directory === undefined ||
    directory.split("/").some((part) => part === "." || part === "..")
  )
    throw new Error(`Unsupported build output: ${glob}`);
  return directory;
}
