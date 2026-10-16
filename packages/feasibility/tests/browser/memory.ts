import type { Browser } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { z } from "zod";

// Chromium process sampling for local Unix fixtures; not a mobile measurement.
export async function observeBrowserMemory(browser: Browser) {
  const session = await browser.newBrowserCDPSession();
  const schema = z.object({
    processInfo: z.array(z.object({ id: z.number().int().positive() })),
  });
  const samples: number[] = [];
  const sample = async () => {
    const processes = schema.parse(
      await session.send("SystemInfo.getProcessInfo"),
    );
    const result = spawnSync(
      "ps",
      ["-o", "rss=", "-p", processes.processInfo.map(({ id }) => id).join(",")],
      { encoding: "utf8", timeout: 2000 },
    );
    if (result.status !== 0)
      throw new Error("Browser RSS measurement unavailable");
    const rss = z
      .array(z.coerce.number().int().nonnegative())
      .min(1)
      .parse(result.stdout.trim().split(/\s+/));
    samples.push(rss.reduce((sum, value) => sum + value * 1024, 0));
  };
  try {
    await sample();
  } catch (error) {
    await session.detach();
    throw error;
  }
  let failure: unknown;
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    pending ??= sample()
      .catch((error: unknown) => {
        failure = error;
      })
      .finally(() => {
        pending = undefined;
      });
  }, 100);
  let stopped = false;
  return {
    async stop() {
      if (!stopped) {
        stopped = true;
        clearInterval(timer);
        await pending;
        await session.detach();
      }
      if (failure) throw failure;
      return {
        sampledBrowserRssBaselineBytes: samples[0],
        sampledBrowserRssPeakBytes: Math.max(...samples),
        memorySampleCount: samples.length,
      };
    },
  };
}
