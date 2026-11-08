import { test as base, chromium, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { z } from "zod";

const execute = promisify(execFile);

// Opt-in orchestration for an already reserved, disposable cloud device.
// The reservation owner must independently enforce expiry and cancellation.
export const test = base.extend<{
  adb: (args: string[], timeout?: number) => Promise<string>;
}>({
  adb: async ({ browserName }, use) => {
    expect(browserName).toBe("chromium");
    if (process.env.EB_ANDROID_DISPOSABLE !== "1")
      throw new Error("Explicit disposable Android authorization is required");
    const serial = z
      .string()
      .regex(/^localhost:[1-9][0-9]{0,4}$/)
      .parse(process.env.EB_ANDROID_SERIAL);
    const model = z
      .string()
      .regex(/^[a-z0-9]+$/)
      .parse(process.env.EB_ANDROID_MODEL);
    const api = z
      .string()
      .regex(/^[0-9]{2}$/)
      .parse(process.env.EB_ANDROID_API);
    const adb = async (args: string[], timeout = 30000) => {
      const { stdout } = await execute("adb", ["-s", serial, ...args], {
        timeout,
        maxBuffer: 2 * 1024 * 1024,
      });
      return stdout.trim();
    };
    expect(await adb(["get-state"])).toBe("device");
    expect(await adb(["shell", "getprop ro.product.device"])).toBe(model);
    expect(await adb(["shell", "getprop ro.build.version.sdk"])).toBe(api);
    await use(adb);
  },
  context: async ({ adb }, use) => {
    const socket = "eb_recovery_" + randomUUID().replaceAll("-", "");
    let port: string | undefined;
    let browser:
      Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
    try {
      await adb(["shell", "am force-stop com.android.chrome"]);
      await adb(["shell", "am set-debug-app --persistent com.android.chrome"]);
      await adb([
        "shell",
        `echo '_ --disable-fre --no-first-run --no-default-browser-check --remote-debugging-socket-name=${socket}' > /data/local/tmp/chrome-command-line`,
      ]);
      await adb([
        "shell",
        "am start -a android.intent.action.VIEW -d about:blank -p com.android.chrome",
      ]);
      await expect
        .poll(() => adb(["shell", "cat /proc/net/unix"]))
        .toContain(socket);
      port = z
        .string()
        .regex(/^[1-9][0-9]{0,4}$/)
        .parse(await adb(["forward", "tcp:0", `localabstract:${socket}`]));
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
        timeout: 30000,
      });
      const context = browser.contexts()[0];
      if (!context) throw new Error("Android default browser context missing");
      console.info(JSON.stringify({ browser: browser.version() }));
      for (const page of context.pages()) await page.close();
      const root = resolve("probes/browser/dist");
      await context.route("http://127.0.0.1:4175/**", async (route) => {
        const url = new URL(route.request().url());
        const file = resolve(
          root,
          "." +
            decodeURIComponent(
              url.pathname === "/" ? "/index.html" : url.pathname,
            ),
        );
        if (!file.startsWith(root + sep)) return route.abort();
        const mime: Record<string, string> = {
          ".html": "text/html",
          ".js": "text/javascript",
          ".css": "text/css",
        };
        try {
          await route.fulfill({
            body: await readFile(file),
            contentType: mime[extname(file)] ?? "application/octet-stream",
          });
        } catch {
          await route.fulfill({ status: 404, body: "" });
        }
      });
      await use(context);
    } finally {
      await browser?.close();
      if (port) await adb(["forward", "--remove", `tcp:${port}`]);
      await adb(["shell", "am force-stop com.android.chrome"]);
      await adb(["shell", "am clear-debug-app"]);
      await adb(["shell", "rm -f /data/local/tmp/chrome-command-line"]);
    }
  },
});
