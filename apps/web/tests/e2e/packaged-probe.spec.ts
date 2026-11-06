import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const python = process.platform === "win32" ? "python" : "python3";
const csp = JSON.parse(
  readFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"),
).app.security.csp;
const renderer = `
import importlib.util,sys
spec=importlib.util.spec_from_file_location('fixture','scripts/check-packaged-local-lifecycle.py')
fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
sys.stdout.write(fixture.adapter_injection_script(sys.stdin.read()))
`;
let directory: string;
let bundle: string;
let injection: string;

test.beforeAll(() => {
  directory = mkdtempSync(join(root, ".local/probe-csp-"));
  const output = join(directory, "probe.js");
  execFileSync(
    "bun",
    [
      "build",
      "packages/platform/probes/local-bootstrap.ts",
      "--target",
      "browser",
      "--format",
      "iife",
      "--outfile",
      output,
    ],
    { cwd: root, timeout: 60_000, stdio: "pipe" },
  );
  bundle = readFileSync(output, "utf8");
  injection = execFileSync(python, ["-c", renderer], {
    cwd: root,
    input: bundle,
    encoding: "utf8",
    maxBuffer: 2 * 1024 * 1024,
    timeout: 10_000,
  });
});

test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true });
});

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      headers: { "Content-Security-Policy": csp },
      body: "<!doctype html><title>Packaged probe policy control</title>",
    }),
  );
  await page.goto("http://127.0.0.1:38322/");
  await page.evaluate(`
    window.__nativeCalls = 0;
    window.__TAURI_INTERNALS__ = { invoke: async (command,args) => {
      const request = JSON.parse(args.payload);
      if (command === 'data_execute') {
        if (window.__nativeCalls >= 4) throw {code:'retry_later',parameters:{},retryable:true};
        window.__nativeCalls++;
        return new Promise(() => {});
      }
      return new Promise(resolve => setTimeout(() => resolve(JSON.stringify({
        protocolVersion:1,
        callId:window.__wrongCallId ? crypto.randomUUID() : request.callId,
        status:'ok', value:{stage:window.__stage ?? 'initializing'}
      })),10));
    }};
  `);
});

test("immediate driver injection reproduces asynchronous CSP validation failure", async ({
  page,
}) => {
  await page.evaluate(bundle);
  const result = await page.evaluate(`(async () => {
    const probe = window.__EB_LOCAL_BOOTSTRAP_PROBE__({callId:()=>crypto.randomUUID(),invoke:window.__TAURI_INTERNALS__.invoke});
    try { await probe.progress(); return {failed:false}; }
    catch(error) { return {failed:true,name:error.name}; }
  })()`);
  expect(result).toEqual({ failed: true, name: "EvalError" });
});

for (const reply of ["valid", "invalid-stage", "wrong-call"] as const) {
  test(`scheduled probe preserves held admission and validates ${reply} response under CSP`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.name));
    expect(
      await page.evaluate(
        `new Promise(done => { (function() { ${injection} })(done); })`,
      ),
    ).toBe(true);
    await page.evaluate(`
      for(let i=0;i<4;i++)window.__ebLifecycleProbe.start();
    `);
    await expect.poll(() => page.evaluate("window.__ebDataPending")).toBe(4);
    await page.evaluate(`
      for(let i=1;i<4;i++)window.__ebLifecycleProbe.cancel(i);
      window.__ebLifecycleProbe.start();
    `);
    await expect
      .poll(() =>
        page.evaluate(
          "Array.from({length:5},(_,i)=>window.__ebLifecycleProbe.read(i))",
        ),
      )
      .toEqual([
        { state: "pending" },
        { state: "failed", code: "cancelled" },
        { state: "failed", code: "cancelled" },
        { state: "failed", code: "cancelled" },
        { state: "failed", code: "retry_later" },
      ]);
    if (reply === "invalid-stage")
      await page.evaluate("window.__stage='invalid-stage'");
    if (reply === "wrong-call")
      await page.evaluate("window.__wrongCallId=true");
    const result = await page.evaluate(`(async () => {
      try { return await window.__ebLifecycleProbe.progress(); }
      catch(error) { return {failed:true,code:error.code}; }
    })()`);
    expect(result).toEqual(
      reply === "valid"
        ? { stage: "initializing" }
        : { failed: true, code: "retry_later" },
    );
    expect(await page.evaluate("window.__ebProgressNative.state")).toBe(
      "fulfilled",
    );
    expect(await page.evaluate("window.__ebProgressNative.dataPending")).toBe(
      4,
    );
    // Normal page events still enforce CSP after the driver initializes the probe.
    expect(
      await page.evaluate(`new Promise(done => setTimeout(() => {
        try { new Function(''); done(false); } catch { done(true); }
      },0))`),
    ).toBe(true);
    expect(errors).toEqual([]);
  });
}

test("scheduled probe reports initialization failure without exposing its error", async ({
  page,
}) => {
  const broken = execFileSync(python, ["-c", renderer], {
    cwd: root,
    input: "throw new Error('synthetic-private-value');",
    encoding: "utf8",
    timeout: 10_000,
  });
  expect(
    await page.evaluate(
      `new Promise(done => { (function() { ${broken} })(done); })`,
    ),
  ).toBe(false);
  expect(await page.evaluate("typeof window.__ebLifecycleProbe")).toBe(
    "undefined",
  );
});
