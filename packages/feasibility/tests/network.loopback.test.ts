import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe("Chrome public-to-loopback permission and CORS boundary", () => {
  let source: Server;
  let target: Server;
  let browser: Browser;
  let origin: string;
  let destination: string;
  let received = 0;

  beforeAll(async () => {
    source = createServer((_request, response) => {
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end("<!doctype html><title>Loopback feasibility</title>");
    });
    target = createServer((request, response) => {
      received++;
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (request.url === "/allowed")
        headers["Access-Control-Allow-Origin"] = origin;
      response.writeHead(200, headers);
      response.end('{"fixture":true}');
    });
    await Promise.all(
      [source, target].map(
        (server) =>
          new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(0, "127.0.0.1", resolve);
          }),
      ),
    );
    const sourceAddress = source.address();
    const targetAddress = target.address();
    if (
      !sourceAddress ||
      typeof sourceAddress === "string" ||
      !targetAddress ||
      typeof targetAddress === "string"
    )
      throw new Error("Missing loopback fixture address");
    origin = `http://127.0.0.1:${sourceAddress.port}`;
    destination = `http://127.0.0.1:${targetAddress.port}`;
    // Official test seam changes only the source address-space classification.
    // The destination remains a real loopback socket, with no security bypass.
    browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      args: [
        `--ip-address-space-overrides=127.0.0.1:${sourceAddress.port}=public`,
      ],
    });
    console.log("Loopback browser version:", browser.version());
  });
  afterAll(async () => {
    await browser?.close();
    for (const server of [source, target]) {
      if (server)
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  async function request(
    context: BrowserContext,
    setting: "granted" | "denied",
    path: string,
    existingPage?: Page,
  ) {
    const page = existingPage ?? (await context.newPage());
    page.on("console", (message) => {
      if (message.type() === "error")
        console.log(
          "Browser boundary diagnostic:",
          message
            .text()
            .replaceAll(origin, "fixture-origin")
            .replaceAll(destination, "fixture-target"),
        );
    });
    const session = await context.newCDPSession(page);
    const { targetInfo } = await session.send("Target.getTargetInfo");
    if (!targetInfo.browserContextId)
      throw new Error("Isolated browser context is required");
    await session.send("Browser.setPermission", {
      permission: { name: "loopback-network" },
      setting,
      origin,
      browserContextId: targetInfo.browserContextId,
    });
    if (page.url() !== origin + "/") await page.goto(origin);
    return page.evaluate(async (url) => {
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(5_000),
          credentials: "omit",
          redirect: "error",
        });
        return await response.text();
      } catch {
        return "network-unavailable";
      }
    }, destination + path);
  }

  it("permits an explicit grant with matching CORS", async () => {
    const context = await browser.newContext();
    try {
      expect(await request(context, "granted", "/allowed")).toBe(
        '{"fixture":true}',
      );
    } finally {
      await context.close();
    }
  });
  it("blocks a denied permission before sending any loopback request", async () => {
    const context = await browser.newContext();
    try {
      const before = received;
      expect(await request(context, "denied", "/allowed")).toBe(
        "network-unavailable",
      );
      expect(received).toBe(before);
    } finally {
      await context.close();
    }
  });
  it("still enforces CORS after permission is granted", async () => {
    const context = await browser.newContext();
    try {
      const before = received;
      expect(await request(context, "granted", "/missing-cors")).toBe(
        "network-unavailable",
      );
      expect(received).toBeGreaterThan(before);
    } finally {
      await context.close();
    }
  });
  it("recovers after the permission changes in the same session", async () => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      expect(await request(context, "denied", "/allowed", page)).toBe(
        "network-unavailable",
      );
      const timeOrigin = await page.evaluate(() => performance.timeOrigin);
      expect(await request(context, "granted", "/allowed", page)).toBe(
        '{"fixture":true}',
      );
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(
        timeOrigin,
      );
    } finally {
      await context.close();
    }
  });
});
