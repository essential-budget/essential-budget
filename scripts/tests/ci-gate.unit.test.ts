import { describe, expect, it } from "vitest";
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
  type GateConfig,
  type GateUnit,
} from "../policy/ci-gate.js";

const scripts = {
  "verify:all": "bun run verify && node scripts/run-local.mjs check:extra",
  verify:
    "bun run format && node scripts/run-local.mjs lint build --concurrency=1 --continue=dependencies-successful &&node scripts/run-local.mjs suite",
  format: "prettier --check .",
  "test:mixed": "node scripts/run-local.mjs one && prettier --check .",
  "loop:a": "bun run loop:b",
  "loop:b": "bun run loop:a",
};
const unit = (key: string): GateUnit => ({ key });
const shard = (key: string, index: number, total: number): GateUnit => ({
  key,
  shard: { index, total },
});

describe("gate script segments", () => {
  it("splits on && with or without spaces", () => {
    expect(scriptSegments("a b &&c  d")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });
  it("refuses other shell syntax and empty segments", () => {
    for (const script of [
      "a | b",
      "a; b",
      "a & b",
      "a > f",
      "a $(b)",
      "a 'b'",
      'a "b"',
      "a \\ b",
    ])
      expect(() => scriptSegments(script)).toThrow("Unsupported shell syntax");
    for (const script of ["a && && b", "&& a", "a &&"])
      expect(() => scriptSegments(script)).toThrow("Empty segment");
  });
});

describe("gate units", () => {
  it("expands delegating scripts and keeps other scripts whole", () => {
    expect(scriptUnits("verify:all", scripts)).toEqual([
      unit("script format"),
      unit("task lint"),
      unit("task build"),
      unit("task suite"),
      unit("task check:extra"),
    ]);
  });
  it("reads one sharded task", () => {
    expect(
      gateUnits(
        ["node", "scripts/run-local.mjs", "check:pwa", "--", "--shard=2/3"],
        scripts,
      ),
    ).toEqual([shard("task check:pwa", 2, 3)]);
  });
  it("refuses flags and arguments that change what runs", () => {
    const local =
      (...rest: string[]) =>
      () =>
        gateUnits(["node", "scripts/run-local.mjs", ...rest], scripts);
    expect(local("lint", "--filter=web")).toThrow("would change what runs");
    expect(local("--concurrency=1")).toThrow("names no task");
    expect(local("a", "b", "--", "--shard=1/2")).toThrow("Only one task");
    expect(local("a", "--", "--grep=x")).toThrow("Only one task");
    expect(local("a", "--", "--shard=1/2", "--x")).toThrow("Only one task");
    expect(local("a", "--", "--shard=3/2")).toThrow("out of range");
  });
  it("refuses unknown, cyclic, mixed and unrecognized segments", () => {
    expect(() => scriptUnits("missing", scripts)).toThrow(
      "Unknown gate script",
    );
    expect(() => scriptUnits("loop:a", scripts)).toThrow("cycle");
    expect(() => scriptUnits("test:mixed", scripts)).toThrow("Unrecognized");
    expect(() => gateUnits(["python3", "x.py"], scripts)).toThrow(
      "Unrecognized",
    );
    expect(() => gateUnits(["bun", "run", "format", "extra"], scripts)).toThrow(
      "Unrecognized",
    );
    expect(() => gateUnits(["bun", "x", "format"], scripts)).toThrow(
      "Unrecognized",
    );
  });
});

describe("gate coverage", () => {
  const expected = [unit("a"), unit("b"), unit("c")];
  it("accepts stages that run every check once, with complete shards", () => {
    expect(
      coverageIssues(expected, {
        one: [unit("a"), unit("b")],
        two: [shard("c", 1, 2)],
        three: [shard("c", 2, 2)],
      }),
    ).toEqual([]);
  });
  it("names missing, extra and repeated checks", () => {
    expect(
      coverageIssues(expected, {
        one: [unit("a"), unit("d"), unit("b"), unit("b")],
      }),
    ).toEqual([
      "CI does not run c",
      "CI runs d, which the local gate does not",
      "CI runs b 2 times",
    ]);
  });
  it("names an empty gate, a sharded or repeated local check", () => {
    expect(coverageIssues([], {})).toEqual([
      "The local gate lists no checks",
      "CI lists no stages",
    ]);
    expect(
      coverageIssues([unit("a"), unit("a"), shard("b", 1, 1)], {
        s: [unit("a"), unit("b")],
      }),
    ).toEqual(["The local gate runs a twice", "The local gate shards b"]);
  });
  it("refuses shards that do not cover a check exactly once", () => {
    const issue = ["CI shards of c do not cover it exactly once"];
    const check = (...units: GateUnit[]) =>
      coverageIssues([unit("c")], { s: units });
    expect(check(shard("c", 1, 2))).toEqual(issue);
    expect(check(shard("c", 1, 2), shard("c", 1, 2))).toEqual(issue);
    expect(check(shard("c", 1, 2), shard("c", 2, 3))).toEqual(issue);
    expect(check(shard("c", 1, 1), unit("c"))).toEqual(issue);
  });
});

const config: GateConfig = gateConfigSchema.parse({
  buildStage: "build",
  coverageJob: "coverage",
  summaryJob: "local-gate",
  fullGateJob: "full-gate",
  stages: { build: ["x"], static: ["y"] },
  reports: { static: ["typescript-coverage.json"] },
});

describe("gate configuration", () => {
  it("accepts consistent names and lists the required jobs", () => {
    expect(configIssues(config)).toEqual([]);
    expect(requiredJobs(config)).toEqual(["build", "static", "coverage"]);
  });
  it("names stages and jobs that do not refer to each other", () => {
    expect(
      configIssues({
        ...config,
        buildStage: "missing",
        reports: { other: ["a.json"] },
        coverageJob: "static",
        summaryJob: "same",
        fullGateJob: "same",
      }),
    ).toEqual([
      "Build stage missing is not a stage",
      "Reports name other, which is not a stage",
      "Job static must not share a stage's name",
      "The coverage, summary and full gate jobs need distinct names",
    ]);
  });
});

const runStep = (stage: string) => ({
  run: `bun scripts/ci-gate.ts run ${stage}`,
});
const workflow = () => ({
  on: { push: null },
  jobs: {
    build: { steps: [{ uses: "actions/checkout@sha" }, runStep("build")] },
    static: { needs: "build", steps: [runStep("static")] },
    coverage: {
      needs: ["static"],
      steps: [{ run: "bun scripts/ci-gate.ts reports" }],
    },
    "local-gate": {
      if: "${{ always() }}",
      needs: ["build", "static", "coverage"],
      steps: [{ run: "echo start\nbun scripts/ci-gate.ts summary" }],
    },
    "full-gate": { steps: [{ run: "bun run verify:foundation" }] },
  },
});

describe("gate workflow", () => {
  it("accepts a workflow that runs each stage in its own job", () => {
    expect(workflowIssues(workflow(), config)).toEqual([]);
    const plain = workflow();
    plain.jobs["local-gate"].if = "always()";
    expect(workflowIssues(plain, config)).toEqual([]);
  });
  it("refuses a workflow without jobs", () => {
    expect(workflowIssues({ on: {} }, config)).toEqual([
      "The workflow does not have the expected shape",
    ]);
  });
  it("names stages run in the wrong job, undefined stages and missing stages", () => {
    const moved = workflow();
    moved.jobs.build.steps = [runStep("static")];
    expect(workflowIssues(moved, config)).toEqual([
      "Job build runs stage static; a stage runs only in its own job",
      "No job runs stage build",
    ]);
    const extra = {
      jobs: { ...workflow().jobs, lint: { steps: [runStep("lint")] } },
    };
    expect(workflowIssues(extra, config)).toEqual([
      "Job lint runs a stage the gate does not define",
    ]);
  });
  it("names a missing coverage check, summary and single-command gate", () => {
    const { build, static: stage } = workflow().jobs;
    expect(workflowIssues({ jobs: { build, static: stage } }, config)).toEqual([
      "Job coverage does not check the coverage reports",
      "Summary job local-gate is missing",
      "Job full-gate does not run the single-command gate",
    ]);
  });
  it("names a summary that can be skipped, needs too little or evaluates nothing", () => {
    const weak = workflow();
    weak.jobs["local-gate"] = {
      if: "success()",
      needs: ["build"],
      steps: [{ run: "true" }],
    };
    expect(workflowIssues(weak, config)).toEqual([
      "Summary job local-gate must run even when a gate job fails",
      "Summary job does not need static",
      "Summary job does not need coverage",
      "Summary job local-gate does not evaluate the gate results",
    ]);
    const bare = workflow();
    const steps = bare.jobs["local-gate"].steps;
    expect(
      workflowIssues(
        { jobs: { ...bare.jobs, "local-gate": { steps } } },
        config,
      ),
    ).toEqual([
      "Summary job local-gate must run even when a gate job fails",
      "Summary job does not need build",
      "Summary job does not need static",
      "Summary job does not need coverage",
    ]);
    const single = workflow();
    single.jobs["local-gate"].needs = ["build"];
    const one = { ...single.jobs["local-gate"], needs: "build" };
    expect(
      workflowIssues({ jobs: { ...single.jobs, "local-gate": one } }, config),
    ).toEqual([
      "Summary job does not need static",
      "Summary job does not need coverage",
    ]);
  });
});

describe("gate summary", () => {
  it("passes only when every required job succeeded", () => {
    const needs = {
      build: { result: "success", outputs: {} },
      static: { result: "success" },
    };
    expect(summaryIssues(needs, ["build", "static"])).toEqual([]);
    expect(
      summaryIssues(
        { build: { result: "failure" }, static: { result: "skipped" } },
        ["build", "static", "coverage"],
      ),
    ).toEqual([
      "Job build ended failure",
      "Job static ended skipped",
      "Job coverage was not reported",
    ]);
  });
  it("refuses malformed results and an empty requirement", () => {
    expect(summaryIssues([], ["build"])).toEqual([
      "The job results do not have the expected shape",
    ]);
    expect(summaryIssues({ build: {} }, ["build"])).toEqual([
      "The job results do not have the expected shape",
    ]);
    expect(summaryIssues({}, [])).toEqual(["No gate jobs are required"]);
  });
});

describe("gate reports and build manifest", () => {
  it("names missing and unexpected reports", () => {
    expect(reportIssues(["a.json"], ["a.json"])).toEqual([]);
    expect(reportIssues(["a.json", "b.json"], ["b.json", "c.json"])).toEqual([
      "Coverage report a.json is missing",
      "Unexpected coverage report c.json",
    ]);
    expect(reportIssues([], [])).toEqual(["No coverage reports are expected"]);
  });
  it("names missing, changed and extra built files", () => {
    expect(manifestIssues({ a: "1" }, { a: "1" })).toEqual([]);
    expect(manifestIssues({ a: "1", b: "2" }, { b: "3", c: "4" })).toEqual([
      "Built file a is missing",
      "Built file b differs from the build stage",
      "File c was not built by the build stage",
    ]);
    expect(manifestIssues({}, {})).toEqual([
      "The build manifest lists no files",
    ]);
  });
  it("reads turbo output directories", () => {
    expect(outputDirectory("dist/**")).toBe("dist");
    expect(outputDirectory("edge/dist/**")).toBe("edge/dist");
    for (const glob of ["dist/*", "../dist/**", "dist/**/*.js", "/dist/**"])
      expect(() => outputDirectory(glob)).toThrow("Unsupported build output");
  });
});
