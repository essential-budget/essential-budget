import { createPwaGateway, type PwaGateway } from "./pwa-gateway-fixture.js";
import { reportNavigationPattern } from "../../packages/core/src/report-route.js";
import { plannerNavigationPattern } from "../../packages/core/src/planner-navigation.js";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  test as base,
  chromium,
  webkit,
  type BrowserContext,
} from "@playwright/test";
export const gateways = new WeakMap<BrowserContext, PwaGateway>();
export const origins = new WeakMap<BrowserContext, string>();
export const external = new WeakMap<BrowserContext, string[]>();
export const revisions = new WeakMap<BrowserContext, () => void>();
type BrowserEngine = "chromium" | "webkit";
const replacements = new WeakMap<
  BrowserContext,
  (engine?: BrowserEngine) => Promise<BrowserContext>
>();
/** Close and remove the owned original profile before starting a clean browser. */
export function replacePwaBrowser(
  context: BrowserContext,
  engine?: BrowserEngine,
): Promise<BrowserContext> {
  const replace = replacements.get(context);
  if (!replace) throw new Error("Browser profile is not owned by this fixture");
  return replace(engine);
}
const servers: Server[] = [];
const files = new Map<string, Buffer>();
export const test = base.extend<{ syntheticGateway: boolean }>({
  syntheticGateway: [false, { option: true }],
  context: async ({ browserName, locale, syntheticGateway }, use) => {
    if (files.size === 0) {
      const root = "apps/web/dist";
      for (const name of await readdir(root, { recursive: true })) {
        if (
          !/\.(?:js|css|html|svg|webmanifest|woff2?|png|wasm)$/.test(name) &&
          !["image-decoder-notices.txt", "grid-notices.txt"].includes(name)
        )
          continue;
        files.set("/" + name, await readFile(join(root, name)));
      }
      if (!files.has("/sw.js") || !files.has("/index.html"))
        throw new Error("Build the application before its PWA checks");
    }
    let revision = 1,
      active = true;
    const server = createServer((request, response) => {
      if (!active || request.method !== "GET") {
        response.writeHead(410);
        response.end();
        return;
      }
      const path = new URL(request.url ?? "/", "http://fixture.invalid")
        .pathname;
      const name =
        /^\/(?:groups|group-invitations|reset-password|owner-recovery|group-member-recovery|notifications|invitations|sharing-requests|budgets(?:\/[0-9a-f-]{36}\/(?:accounts|categories|flows|planner|history|reports|open|sharing))?|preferences|user\/settings)?$/.test(
          path,
        ) ||
        plannerNavigationPattern.test(path) ||
        reportNavigationPattern.test(path)
          ? "/index.html"
          : path;
      let bytes = files.get(name);
      if (bytes && name === "/sw.js")
        bytes = Buffer.concat([
          bytes,
          Buffer.from(
            `\n/* Isolated update fixture revision ${revision}. */\n`,
          ),
        ]);
      const type = name.endsWith(".wasm")
        ? "application/wasm"
        : name.endsWith(".html")
          ? "text/html"
          : name.endsWith(".css")
            ? "text/css"
            : name.endsWith(".svg")
              ? "image/svg+xml"
              : name.endsWith(".txt")
                ? "text/plain; charset=utf-8"
                : name.endsWith(".png")
                  ? "image/png"
                  : name.endsWith(".webmanifest")
                    ? "application/manifest+json"
                    : name.endsWith(".woff2")
                      ? "font/woff2"
                      : "text/javascript";
      response.writeHead(bytes ? 200 : 404, {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      response.end(bytes);
    });
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing PWA fixture port");
    const origin = `http://127.0.0.1:${address.port}`;
    let profile = await mkdtemp(join(tmpdir(), "eb-pwa-runtime-"));
    let gateway: PwaGateway | undefined;
    let current: BrowserContext | undefined;
    const initialEngine = browserName === "webkit" ? "webkit" : "chromium";
    const launch = async (engine: BrowserEngine) => {
      const context = await (
        engine === "webkit" ? webkit : chromium
      ).launchPersistentContext(profile, {
        headless: true,
        serviceWorkers: "allow",
        acceptDownloads: true,
        ...(gateway
          ? { proxy: { server: gateway.url }, ignoreHTTPSErrors: true }
          : {}),
        baseURL: origin,
        ...(locale ? { locale } : {}),
      });
      try {
        origins.set(context, origin);
        if (gateway) gateways.set(context, gateway);
        revisions.set(context, () => {
          revision++;
        });
        const requests: string[] = [];
        external.set(context, requests);
        context.on("request", (request) => {
          if (new URL(request.url()).origin !== origin)
            requests.push(request.url());
        });
        await context.route("**/*", async (route) => {
          if (
            new URL(route.request().url()).origin === origin ||
            (gateway &&
              new URL(route.request().url()).origin ===
                "https://" + "a".repeat(20) + ".supabase.co")
          )
            await route.continue();
          else await route.abort();
        });
        return context;
      } catch (error) {
        await context.close();
        throw error;
      }
    };
    try {
      if (syntheticGateway) gateway = await createPwaGateway(origin);
      current = await launch(initialEngine);
      const replace = async (engine: BrowserEngine = initialEngine) => {
        if (!current) throw new Error("Original browser is unavailable");
        const original = current;
        replacements.delete(original);
        await original.close();
        current = undefined;
        await rm(profile, { recursive: true, force: true });
        if (existsSync(profile))
          throw new Error("Original browser profile remains");
        profile = await mkdtemp(join(tmpdir(), "eb-pwa-runtime-"));
        current = await launch(engine);
        replacements.set(current, replace);
        return current;
      };
      replacements.set(current, replace);
      try {
        await use(current);
      } finally {
        if (current) {
          replacements.delete(current);
          await current.close();
        }
      }
    } finally {
      active = false;
      try {
        await gateway?.close();
      } finally {
        await rm(profile, { recursive: true, force: true });
      }
    }
  },
});
test.afterAll(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
