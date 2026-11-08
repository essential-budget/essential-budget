import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { afterAll, beforeAll, expect, it } from "vitest";
import { DisposableDatabase } from "../src/disposable-database.js";

// A Management API contract substitute, backed by real disposable PostgreSQL.
// It does not simulate Auth, Realtime, or Edge runtime evidence.
const seedRef = "tsrqponmlkjihgfedcba";
const projectRef = "abcdefghijklmnopqrst";
const organization = "synthetic-test-organization";
const token = `sbp_fc_local_fixture_${randomUUID()}`;
const readToken = `sbp_fc_read_fixture_${randomUUID()}`;
let deniedWrites = 0;
const projectShape = {
  id: "local-disposable-project",
  ref: projectRef,
  organization_slug: organization,
  name: "",
  status: "ACTIVE_HEALTHY",
};
let project: typeof projectShape | undefined;
let staleDeletion: typeof projectShape | undefined;
let absenceReads = 0;
let identityReads = 0;
let signupDisabled = false;
let privateOnly = false;
const history = new Map<string, { version: string; name: string }>();
const observed: string[] = [];
let database: DisposableDatabase;
let server: Server;
let directory: string;

beforeAll(async () => {
  database = await DisposableDatabase.create();
  await database.sql("CREATE ROLE anon; CREATE ROLE authenticated;");
  directory = await mkdtemp(join(tmpdir(), "eb-management-contract-"));
  server = createServer(async (request, response) => {
    const send = (status: number, body?: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    try {
      const limited = request.headers.authorization === `Bearer ${readToken}`;
      const allowedRead =
        limited &&
        request.method === "GET" &&
        request.url === `/v1/projects/${projectRef}` &&
        project;
      if (limited && request.method === "PATCH") deniedWrites++;
      if (request.headers.authorization !== `Bearer ${token}` && !allowedRead) {
        send(403, { message: "Forbidden" });
        return;
      }
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const route = `${request.method} ${url.pathname}`;
      observed.push(route);
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const raw = Buffer.concat(chunks).toString();
      const json: unknown = request.headers["content-type"]?.startsWith(
        "application/json",
      )
        ? JSON.parse(raw)
        : null;
      if (route === `GET /v1/projects/${seedRef}`) {
        send(200, {
          ...projectShape,
          ref: seedRef,
          id: "seed-project",
          name: "seed",
        });
      } else if (route === `GET /v1/organizations/${organization}`) {
        send(200, { plan: "free" });
      } else if (route === "GET /v1/projects/available-regions") {
        send(200, { all: { specific: [{ code: "us-east-1" }] } });
      } else if (route === "POST /v1/projects") {
        const body = z
          .object({
            name: z.string().regex(/^eb-probe-/),
            organization_slug: z.literal(organization),
            db_pass: z.string().min(20),
            region_selection: z.object({
              type: z.literal("specific"),
              code: z.literal("us-east-1"),
            }),
          })
          .parse(json);
        if (project) throw new Error("Duplicate creation");
        project = { ...projectShape, name: body.name };
        send(201, project);
      } else if (route === `GET /v1/organizations/${organization}/projects`) {
        const observedProject = project ?? staleDeletion;
        const projects = [
          { ref: seedRef, name: "seed" },
          ...(observedProject ? [observedProject] : []),
        ];
        if (!project) absenceReads++;
        staleDeletion = undefined;
        send(200, {
          projects,
          pagination: { offset: 0, limit: 100, count: projects.length },
        });
      } else if (!project) {
        send(403, { message: "Forbidden" });
      } else if (route === `GET /v1/projects/${projectRef}`) {
        identityReads++;
        if (identityReads === 2 || identityReads === 3) {
          send(200, {
            ...project,
            name: "inconsistent-fixture",
            organization_slug: "inconsistent-fixture",
          });
          return;
        }
        send(200, project);
      } else if (route === `GET /v1/projects/${projectRef}/health`) {
        if (url.searchParams.has("timeout_ms")) {
          send(400, { message: "timeout_ms rejected" });
          return;
        }
        send(
          200,
          ["auth", "db", "rest", "realtime"].map((name) => ({
            name,
            status: "ACTIVE_HEALTHY",
            healthy: true,
          })),
        );
      } else if (route === `PATCH /v1/projects/${projectRef}/config/auth`) {
        if (identityReads < 4)
          throw new Error("Mutation preceded identity reconciliation");
        signupDisabled = z
          .object({ disable_signup: z.boolean() })
          .parse(json).disable_signup;
        send(200, { disable_signup: signupDisabled });
      } else if (route === `PATCH /v1/projects/${projectRef}/config/realtime`) {
        privateOnly = z
          .object({ private_only: z.boolean() })
          .parse(json).private_only;
        send(204);
      } else if (route === `GET /v1/projects/${projectRef}/config/auth`) {
        send(200, { disable_signup: signupDisabled });
      } else if (route === `GET /v1/projects/${projectRef}/config/realtime`) {
        send(200, { private_only: privateOnly });
      } else if (
        route === `POST /v1/projects/${projectRef}/database/migrations`
      ) {
        const body = z
          .object({ query: z.string().min(1), name: z.string() })
          .parse(json);
        const key = z.string().uuid().parse(request.headers["idempotency-key"]);
        try {
          await database.sql(`BEGIN;\n${body.query}\nCOMMIT;`);
          if (!history.has(key))
            history.set(key, { version: "20261015000000", name: body.name });
          send(200, {});
        } catch {
          // The hosted API reports SQL failures as 400, including repeated DDL.
          send(400, {
            message: history.has(key)
              ? "relation already exists"
              : "division by zero",
          });
        }
      } else if (
        route === `GET /v1/projects/${projectRef}/database/migrations`
      ) {
        send(200, [...history.values()]);
      } else if (route === `POST /v1/projects/${projectRef}/database/query`) {
        const body = z
          .object({
            query: z.string().startsWith("SELECT "),
            read_only: z.literal(true),
          })
          .parse(json);
        const query = body.query.replace(/;$/, "");
        const output = await database.sql(
          `BEGIN READ ONLY; SELECT COALESCE(json_agg(result), '[]') FROM (${query}) AS result; ROLLBACK;`,
        );
        const row = output.split("\n").find((line) => line.startsWith("["));
        if (!row) throw new Error("Missing SQL result");
        send(201, JSON.parse(row));
      } else if (route === `POST /v1/projects/${projectRef}/functions/deploy`) {
        expect(request.headers["content-type"]).toContain(
          "multipart/form-data",
        );
        expect(raw).toContain('"entrypoint_path": "index.js"');
        expect(raw).toContain('"verify_jwt": true');
        expect(raw).toContain("Deno.serve");
        send(201, {
          id: randomUUID(),
          slug: "eb-probe",
          name: "eb-probe",
          status: "ACTIVE",
          version: 1,
          verify_jwt: true,
        });
      } else if (route === `POST /v1/projects/${projectRef}/pause`) {
        project.status = "INACTIVE";
        send(200);
      } else if (route === `POST /v1/projects/${projectRef}/restore`) {
        project.status = "ACTIVE_HEALTHY";
        send(200);
      } else if (route === `DELETE /v1/projects/${projectRef}`) {
        staleDeletion = project;
        project = undefined;
        send(200, { ref: projectRef });
      } else {
        send(500, { message: "Unexpected contract request" });
      }
    } catch {
      send(500, { message: "Local contract boundary rejected request" });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterAll(async () => {
  if (server)
    await new Promise<void>((resolve) => server.close(() => resolve()));
  if (database) await database.dispose();
  if (directory) await rm(directory, { recursive: true, force: true });
});

it("runs the observed management contract against real rollback and retry behavior", async () => {
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test listener");
  const driver = fileURLToPath(
    new URL("./management-substitute.py", import.meta.url),
  );
  const result = await new Promise<{ code: number | null; output: string }>(
    (resolve, reject) => {
      const child = spawn(
        "python3",
        [driver, String(address.port), directory],
        { timeout: 45000 },
      );
      let output = "";
      child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString();
      });
      child.stderr.on("data", (chunk: Buffer) => {
        output += chunk.toString();
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, output }));
      child.stdin.end(
        JSON.stringify({
          management_access_token: token,
          management_read_only_token: readToken,
          project_ref: seedRef,
        }),
      );
    },
  );
  expect(result.code, result.output).toBe(0);
  expect(result.output).not.toContain(token);
  expect(result.output).not.toContain(readToken);
  expect(deniedWrites).toBe(1);
  expect(absenceReads).toBe(2);
  expect(result.output.match(/ownership-reconciliation retry/g)).toHaveLength(
    2,
  );
  expect(result.output).toContain("absence-reconciliation retry");
  expect(project).toBeUndefined();
  expect([...history.values()]).toEqual([
    { version: "20261015000000", name: "eb_success" },
  ]);
  expect(
    await database.sql("SELECT count(*) FROM public.eb_probe_marker"),
  ).toBe("1");
  expect(
    await database.sql(
      "SELECT to_regclass('public.eb_failed_migration') IS NULL",
    ),
  ).toBe("t");
  expect(observed).toContain(
    `POST /v1/projects/${projectRef}/functions/deploy`,
  );
  expect(observed).toContain(`POST /v1/projects/${projectRef}/pause`);
  expect(observed).toContain(`POST /v1/projects/${projectRef}/restore`);
  expect(observed).not.toContain(`DELETE /v1/projects/${seedRef}`);
});
