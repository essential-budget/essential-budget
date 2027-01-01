import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { afterEach, beforeEach, expect, it } from "vitest";

// A loopback stand-in for the Management API and the function runtime, scripted as two providers:
// one that behaves as documented, and one that shows the unsafe outcome of every question the
// measurement asks. It rehearses the controller; it is not evidence about the hosted provider.
const seedRef = "tsrqponmlkjihgfedcba";
const projectRef = "abcdefghijklmnopqrst";
const organization = "synthetic-test-organization";
const token = `sbp_fc_local_fixture_${randomUUID()}`;
const publishable = `sb_publishable_fixture_${randomUUID()}`;
const secret = `sb_secret_fixture_${randomUUID()}`;
const controller = fileURLToPath(
  new URL("../probes/hosted-function-switch.py", import.meta.url),
);
const driver = fileURLToPath(
  new URL("./function-switch-substitute.py", import.meta.url),
);
const entrySchema = z.strictObject({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  status: z.literal("ACTIVE"),
  version: z.number().int(),
  verify_jwt: z.literal(false),
  entrypoint_path: z.string(),
  import_map: z.literal(false),
  ezbr_sha256: z.string().nullable(),
  created_at: z.number().int(),
});
const ledgerSchema = z.looseObject({
  mode: z.literal("local-function-switch-rehearsal"),
  measurement: z.literal("complete"),
  cleanup: z.literal("complete"),
  outcomes: z.record(z.string(), z.string()),
  timelines: z.record(z.string(), z.unknown()),
  parameters: z.strictObject({
    interval_ms: z.number(),
    window_seconds: z.number(),
    planned_samples: z.number(),
  }),
});

const roundsSchema = z.array(z.looseObject({ after_action: z.boolean() }));
type Mode = "documented" | "unsafe";
type Deployed = {
  id: string;
  versions: Map<number, string>;
  latest: number;
  listed: number;
  // When each marker begins serving; the last one whose time has come is served.
  serving: { marker: string; from: number }[];
};
const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));
const body = (request: IncomingMessage) =>
  new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });

let server: Server;
let directory: string;
let mode: Mode;
let project:
  | {
      id: string;
      ref: string;
      organization_slug: string;
      name: string;
      status: string;
    }
  | undefined;
let functions: Map<string, Deployed>;
let observed: string[];
let staleListing: unknown[] | undefined;
let lagged: boolean;
let inFlight: number;
// The controller samples in rounds of ten requests, one for each function. The documented provider
// switches between rounds, so what the rehearsal reads never depends on where in a round it lands.
const roundSize = 10;
let sampled: number;
let betweenRounds: (() => void)[];
const roundEnd = () =>
  sampled % roundSize === 0
    ? Promise.resolve()
    : new Promise<void>((resolve) => betweenRounds.push(resolve));

function served(slug: string) {
  const deployed = functions.get(slug);
  const now = Date.now();
  return deployed?.serving.filter((entry) => entry.from <= now).at(-1)?.marker;
}
function listing() {
  return [...functions.entries()].map(([slug, deployed]) => ({
    id: deployed.id,
    slug,
    name: slug,
    status: "ACTIVE",
    version: deployed.listed,
  }));
}
function serve(slug: string, version: number, from = Date.now()) {
  const deployed = functions.get(slug)!;
  deployed.listed = version;
  deployed.serving.push({ marker: deployed.versions.get(version)!, from });
}

// Every switch as it arrived, so the rehearsal can show that S9's two writers really overlapped
// with sets newer than the published one, and that S5's valid entries were not older versions.
let switches: { start: number; end: number; newer: boolean }[];
let olderInPartial: boolean;
// S9's two writers send at once, but their requests can arrive any distance apart. The provider holds
// each until both have arrived, so they always overlap and both meet the same published set. A
// controller that sent one only after the other's reply would never release the first.
const racers = new Set(["left", "right"]);
let arrived: (() => void)[];
const bothWriters = () =>
  new Promise<void>((resolve) => {
    arrived.push(resolve);
    if (arrived.length === racers.size) for (const resume of arrived) resume();
  });

async function switchSet(entries: z.infer<typeof entrySchema>[]) {
  const listed = (entry: { slug: string }) =>
    functions.get(entry.slug)?.listed ?? 0;
  const arrival = {
    start: Date.now(),
    end: Infinity,
    newer: entries.every((entry) => entry.version > listed(entry)),
  };
  switches.push(arrival);
  const valid = entries.filter((entry) =>
    functions.get(entry.slug)?.versions.has(entry.version),
  );
  if (
    valid.length < entries.length &&
    valid.some((entry) => entry.version <= listed(entry))
  )
    olderInPartial = true;
  const racing = entries.every((entry) =>
    racers.has(functions.get(entry.slug)?.versions.get(entry.version) ?? ""),
  );
  try {
    if (racing) await bothWriters();
    await delay(20);
    if (mode === "documented") await roundEnd();
    return await applySwitch(entries);
  } finally {
    arrival.end = Date.now();
  }
}

async function applySwitch(entries: z.infer<typeof entrySchema>[]) {
  const known = entries.every((entry) =>
    functions.get(entry.slug)?.versions.has(entry.version),
  );
  if (mode === "documented") {
    // Validated whole, ordered by version, applied at once.
    if (!known) return 400;
    if (
      entries.some((entry) => entry.version < functions.get(entry.slug)!.listed)
    )
      return 409;
    const now = Date.now();
    for (const entry of entries) serve(entry.slug, entry.version, now);
    return 200;
  }
  // Unsafe: a resend makes new versions, entries apply one by one and roll out over time, a
  // refusal comes after the valid entries were applied, and a switch that starts while another is
  // in flight applies its entries in reverse, so the two interleave to a mixed set. In the first
  // switch, one straggler starts serving only after the observation window has ended.
  const second = inFlight > 0;
  const first = !lagged;
  inFlight++;
  const resend = entries.every(
    (entry) => functions.get(entry.slug)?.listed === entry.version,
  );
  if (!lagged) {
    lagged = true;
    staleListing = listing();
  }
  const ordered = second ? [...entries].reverse() : entries;
  for (const [index, entry] of ordered.entries()) {
    const deployed = functions.get(entry.slug);
    if (!deployed?.versions.has(entry.version)) continue;
    let version = entry.version;
    if (resend) {
      version = ++deployed.latest;
      deployed.versions.set(version, deployed.versions.get(entry.version)!);
    }
    const straggler = first && index === ordered.length - 1;
    serve(entry.slug, version, Date.now() + (straggler ? 2_500 : index * 60));
    await delay(15);
  }
  inFlight--;
  return known ? 200 : 400;
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "eb-function-switch-"));
  project = undefined;
  functions = new Map();
  observed = [];
  staleListing = undefined;
  lagged = false;
  inFlight = 0;
  sampled = 0;
  betweenRounds = [];
  switches = [];
  olderInPartial = false;
  arrived = [];
  server = createServer(async (request, response) => {
    const send = (status: number, value?: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(value === undefined ? undefined : JSON.stringify(value));
    };
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const raw = await body(request);
      observed.push(`${request.method} ${url.pathname}${url.search}`);
      if (url.pathname.startsWith("/__runtime/functions/v1/")) {
        if (request.headers.apikey !== publishable) return send(401);
        const marker = served(
          url.pathname.slice("/__runtime/functions/v1/".length),
        );
        if (++sampled % roundSize === 0)
          for (const resume of betweenRounds.splice(0)) resume();
        return marker === undefined ? send(404) : send(200, { marker });
      }
      if (request.headers.authorization !== `Bearer ${token}`)
        return send(403, { message: "Forbidden" });
      const prefix = `/v1/projects/${projectRef}`;
      const route = `${request.method} ${url.pathname}`;
      const seed = {
        id: "seed",
        ref: seedRef,
        organization_slug: organization,
        name: "seed",
        status: "ACTIVE_HEALTHY",
      };
      if (route === `GET /v1/projects/${seedRef}`) return send(200, seed);
      if (route === `GET /v1/organizations/${organization}`)
        return send(200, { plan: "free" });
      if (route === `GET /v1/organizations/${organization}/projects`) {
        const projects = project ? [seed, project] : [seed];
        return send(200, {
          projects,
          pagination: { offset: 0, count: projects.length, limit: 100 },
        });
      }
      if (route === "POST /v1/projects") {
        const { name } = z
          .looseObject({ name: z.string() })
          .parse(JSON.parse(raw.toString()));
        project = {
          id: "local-switch-project",
          ref: projectRef,
          organization_slug: organization,
          name,
          status: "ACTIVE_HEALTHY",
        };
        return send(201, project);
      }
      if (!project) return send(404, { message: "Not found" });
      if (route === `GET ${prefix}`) return send(200, project);
      if (route === `DELETE ${prefix}`) {
        project = undefined;
        return send(200, {});
      }
      if (route === `GET ${prefix}/health`)
        return send(
          200,
          ["auth", "db", "rest", "realtime"].map((name) => ({
            name,
            status: "ACTIVE_HEALTHY",
          })),
        );
      if (route === `PATCH ${prefix}/config/auth`) return send(200, {});
      if (route === `GET ${prefix}/config/auth`)
        return send(200, { disable_signup: true });
      if (route === `GET ${prefix}/api-keys`)
        return send(200, [
          { type: "publishable", api_key: publishable },
          { type: "secret", api_key: secret },
        ]);
      if (route === `GET ${prefix}/functions`) {
        if (staleListing) {
          const value = staleListing;
          staleListing = undefined;
          return send(200, value);
        }
        return send(200, listing());
      }
      if (route === `POST ${prefix}/functions/deploy`) {
        const slug = url.searchParams.get("slug")!;
        const text = raw.toString();
        expect(text).toContain('"verify_jwt": false');
        const marker = /marker: "([a-z]+)"/.exec(text)![1]!;
        const deployed: Deployed = functions.get(slug) ?? {
          id: randomUUID(),
          versions: new Map(),
          latest: 0,
          listed: 0,
          serving: [],
        };
        functions.set(slug, deployed);
        const version = ++deployed.latest;
        deployed.versions.set(version, marker);
        const bundleOnly = url.searchParams.get("bundleOnly") === "1";
        if (!bundleOnly) serve(slug, version);
        // Unsafe: a bundle-only upload to the first function serves at once, without being listed.
        else if (mode === "unsafe" && slug === "eb-switch-0")
          deployed.serving.push({ marker, from: Date.now() });
        // Unsafe: staging replies 200 and omits the optional bundle hash.
        const terse = mode === "unsafe" && bundleOnly;
        return send(terse ? 200 : 201, {
          id: deployed.id,
          slug,
          name: slug,
          status: "ACTIVE",
          version,
          verify_jwt: false,
          entrypoint_path: "file:///index.js",
          import_map: false,
          ...(terse ? {} : { ezbr_sha256: "0".repeat(64) }),
          created_at: 1_700_000_000_000,
        });
      }
      if (route === `PUT ${prefix}/functions`) {
        const entries = z.array(entrySchema).parse(JSON.parse(raw.toString()));
        const status = await switchSet(entries);
        return send(
          status,
          status === 200 ? { functions: listing() } : { message: "Refused" },
        );
      }
      return send(404, { message: "Unscripted route" });
    } catch (error) {
      send(500, { message: String(error) });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(directory, { recursive: true, force: true });
});

async function rehearse(scripted: Mode, stagedUploads: number) {
  mode = scripted;
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing listener");
  const result = await new Promise<{ code: number | null; output: string }>(
    (resolve, reject) => {
      const child = spawn(
        "python3",
        [driver, String(address.port), directory, "100", "1"],
        { timeout: 110_000 },
      );
      let output = "";
      child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, output }));
      child.stdin.end(
        JSON.stringify({
          management_access_token: token,
          project_ref: seedRef,
        }),
      );
    },
  );
  const [run] = await readdir(directory);
  const text = await readFile(join(directory, run!, "ledger.json"), "utf8");
  for (const value of [token, publishable, secret]) {
    expect(result.output).not.toContain(value);
    expect(text).not.toContain(value);
  }
  expect(result.code, result.output).toBe(0);
  expect(project).toBeUndefined();
  expect(observed).not.toContain(`DELETE /v1/projects/${seedRef}`);
  expect(observed).toContain(`DELETE /v1/projects/${projectRef}`);
  const deploys = observed.filter((entry) =>
    entry.includes("/functions/deploy"),
  );
  expect(
    deploys.filter((entry) => !entry.includes("bundleOnly=1")),
  ).toHaveLength(10);
  expect(
    deploys.filter((entry) => entry.includes("bundleOnly=1")),
  ).toHaveLength(stagedUploads);
  const overlapping = switches.filter((first) =>
    switches.some(
      (second) =>
        second !== first &&
        first.start < second.end &&
        second.start < first.end,
    ),
  );
  expect(overlapping).toHaveLength(2);
  expect(overlapping.every((arrival) => arrival.newer)).toBe(true);
  expect(olderInPartial).toBe(false);
  const ledger = ledgerSchema.parse(JSON.parse(text));
  // Every observation that ran an action kept sampling after the action's reply.
  const acted = Object.keys(ledger.timelines)
    .filter((key) => key.endsWith("-action-ms"))
    .map((key) => key.slice(0, -"-action-ms".length));
  expect(acted.length).toBeGreaterThanOrEqual(8);
  for (const label of acted)
    expect(
      roundsSchema
        .parse(ledger.timelines[label])
        .some((round) => round.after_action),
      label,
    ).toBe(true);
  return ledger;
}

it(
  "reports each documented behavior as its own outcome",
  { timeout: 120_000 },
  async () => {
    // Seven staged sets of ten and one late upload; only S10's accepted switch needed mending.
    const ledger = await rehearse("documented", 61);
    expect(ledger.outcomes).toEqual({
      S1: "inert",
      S2: "receipts-name-published-version",
      S3: "listed-together",
      S4: "no-mixed-round-seen",
      S5: "refused",
      S6: "harmless",
      S7: "refused",
      S8: "harmless",
      S9: "one-whole-set",
      // Version ordering cannot refuse a late switch naming a newer upload.
      S10: "accepted-applied",
    });
    expect(ledger.parameters).toEqual({
      interval_ms: 100,
      window_seconds: 1,
      planned_samples: 14 * 10 * (2 * 11 + 1),
    });
  },
);

it(
  "reports each unsafe behavior as its own outcome and still cleans up",
  { timeout: 120_000 },
  async () => {
    // Five steps left the set changed (S4's straggler, S6, S5, S7 and S8), so five mending sets
    // were staged.
    const ledger = await rehearse("unsafe", 101);
    expect(ledger.outcomes).toEqual({
      S1: "served-changed",
      S2: "receipts-name-published-version",
      S3: "listed-partial",
      S4: "mixed",
      S5: "refused-partial",
      S6: "changed",
      S7: "accepted-applied",
      S8: "served-changed",
      S9: "mixed-sets",
      // The late upload already served, so the switch after it cannot be told apart.
      S10: "not-separable",
    });
  },
);

it("refuses to start or read input without explicit opt-in", () => {
  const input = "synthetic-sensitive-input-must-not-be-echoed";
  const result = spawnSync(
    "python3",
    [controller, "--interval-ms", "100", "--window-seconds", "2"],
    { input, encoding: "utf8", timeout: 10_000 },
  );
  expect(result.status).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("--allow-hosted-validation");
  expect(result.stderr).not.toContain(input);
});

it("passes the controller's offline classification controls", () => {
  const result = spawnSync(
    "python3",
    [fileURLToPath(new URL("./function-switch-controls.py", import.meta.url))],
    { encoding: "utf8", timeout: 15_000, stdio: ["ignore", "pipe", "pipe"] },
  );
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stderr).toMatch(/Ran \d+ tests/);
});
