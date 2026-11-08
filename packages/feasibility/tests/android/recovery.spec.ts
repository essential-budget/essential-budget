import { expect } from "@playwright/test";
import { test } from "./fixture.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, stat, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const execute = promisify(execFile);

test.beforeEach(async ({ page }) => {
  await page.goto("http://127.0.0.1:4175/");
  await expect(page.locator("#archive-status")).toHaveText("idle");
});

test("physical Android saves a near-1 GB archive with independently verified ZIP integrity", async ({
  page,
  context,
  adb,
}) => {
  const remote = "/sdcard/Download/synthetic-recovery.zip";
  const space = await statfs(tmpdir());
  expect(space.bavail * space.bsize).toBeGreaterThan(1_500_000_000);
  // Never replace a preexisting download, even on the disposable target.
  expect(
    await adb(["shell", `if test -e ${remote}; then echo exists; fi`]),
  ).toBe("");
  const directory = await mkdtemp(join(tmpdir(), "eb-android-recovery-"));
  const destination = join(directory, "archive.zip");
  let created = false;
  try {
    const started = Date.now();
    await page.locator("#archive-large").click();
    await expect(page.locator("#archive-status")).toHaveText("ready", {
      timeout: 120000,
    });
    const bytes = Number(
      await page.locator("#archive-status").getAttribute("data-bytes"),
    );
    expect(bytes).toBeGreaterThan(1_000_000_000);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Browser.setDownloadBehavior", { behavior: "default" });
    created = true;
    await page.locator("#archive-save").click();
    await expect
      .poll(
        () =>
          adb(["shell", `stat -c %s ${remote} 2>/dev/null || echo missing`]),
        {
          timeout: 30000,
        },
      )
      .toBe(String(bytes));
    await adb(["pull", remote, destination], 120000);
    expect((await stat(destination)).size).toBe(bytes);
    await execute(
      "python3",
      [
        "-c",
        "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert set(z.namelist())=={'key.age','00000001.age'}; assert z.testzip() is None; assert all(z.open(n).read(22)==b'age-encryption.org/v1\\n' for n in z.namelist())",
        destination,
      ],
      { timeout: 30000 },
    );
    console.info(
      JSON.stringify({
        proof: "physical-android-download",
        bytes,
        zipCrcVerified: true,
        elapsedMs: Date.now() - started,
      }),
    );
    await page.locator("#archive-remove").click();
    await expect(page.locator("#archive-status")).toHaveText("removed");
  } finally {
    if (created) await adb(["shell", `rm -f ${remote}`]);
    await rm(directory, { recursive: true, force: true });
  }
});

test("physical Android derives and recovers the identity while the page responds", async ({
  page,
}) => {
  const before = Number(await page.locator("#heartbeat").textContent());
  await page.locator("#start").click();
  await expect(page.locator("#status")).toHaveText("complete", {
    timeout: 60000,
  });
  expect(
    Number(await page.locator("#heartbeat").textContent()),
  ).toBeGreaterThan(before + 3);
  console.info(
    JSON.stringify({
      proof: "physical-android-identity",
      measurement: await page.locator("#measurement").textContent(),
    }),
  );
});

test("physical Android cancels active archive generation and removes partial storage", async ({
  page,
}) => {
  await page.locator("#archive-large").click();
  await expect(page.locator("#archive-status")).toHaveText("streaming", {
    timeout: 60000,
  });
  await expect
    .poll(async () =>
      Number(await page.locator("#archive-status").getAttribute("data-bytes")),
    )
    .toBeGreaterThan(0);
  const run = await page.locator("#archive-status").getAttribute("data-run");
  if (!run) throw new Error("Fixture ownership marker missing");
  await page.locator("#archive-cancel").click();
  await expect(page.locator("#archive-status")).toHaveText("canceled");
  expect(
    await page.evaluate(async (run) => {
      const root = await navigator.storage.getDirectory();
      const parent = await root.getDirectoryHandle("eb-recovery-fixture");
      try {
        await parent.getDirectoryHandle(run);
        return false;
      } catch (error) {
        return error instanceof DOMException && error.name === "NotFoundError";
      }
    }, run),
  ).toBe(true);
  await expect(page.locator("#archive-save")).toBeHidden();
});

test("physical Android refuses insufficient origin quota and recovers after it is restored", async ({
  page,
  context,
}) => {
  const cdp = await context.newCDPSession(page);
  try {
    await cdp.send("Storage.overrideQuotaForOrigin", {
      origin: "http://127.0.0.1:4175",
      quotaSize: 1024 * 1024,
    });
    await page.locator("#archive-small").click();
    await expect(page.locator("#archive-status")).toHaveText(
      /^(insufficient-storage|storage-write-failed)$/,
    );
    await expect(page.locator("#archive-save")).toBeHidden();
  } finally {
    await cdp.send("Storage.overrideQuotaForOrigin", {
      origin: "http://127.0.0.1:4175",
    });
    await cdp.detach();
  }
  await page.locator("#archive-small").click();
  await expect(page.locator("#archive-status")).toHaveText("ready", {
    timeout: 60000,
  });
  await page.locator("#archive-remove").click();
  await expect(page.locator("#archive-status")).toHaveText("removed");
});

test("physical Android cancels an actual browser download", async ({
  page,
  context,
  adb,
}) => {
  const remote = "/sdcard/Download/synthetic-recovery.zip";
  expect(
    await adb(["shell", `if test -e ${remote}; then echo exists; fi`]),
  ).toBe("");
  const downloadsBefore = await adb(["shell", "ls -A /sdcard/Download"]);
  const browser = context.browser();
  if (!browser) throw new Error("Android browser connection missing");
  const cdp = await browser.newBrowserCDPSession();
  let started = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await page.locator("#archive-large").click();
    await expect(page.locator("#archive-status")).toHaveText("ready", {
      timeout: 120000,
    });
    await cdp.send("Browser.setDownloadBehavior", {
      behavior: "default",
      eventsEnabled: true,
    });
    let guid: string | undefined;
    let state: string | undefined;
    cdp.on("Browser.downloadProgress", (event: unknown) => {
      const parsed = z
        .object({ guid: z.string(), state: z.string() })
        .parse(event);
      if (parsed.guid === guid) state = parsed.state;
    });
    const canceled = new Promise<void>((resolve, reject) => {
      deadline = setTimeout(
        () => reject(new Error("Android download event deadline")),
        15000,
      );
      cdp.once("Browser.downloadWillBegin", (event: unknown) => {
        const parsed = z
          .object({
            guid: z.string(),
            suggestedFilename: z.literal("synthetic-recovery.zip"),
          })
          .safeParse(event);
        if (!parsed.success)
          return reject(new Error("Unexpected Android download identity"));
        guid = parsed.data.guid;
        void cdp
          .send("Browser.cancelDownload", { guid })
          .then(() => resolve(), reject);
      });
    });
    started = true;
    await Promise.all([canceled, page.locator("#archive-save").click()]);
    await expect.poll(() => state).toBe("canceled");
    await expect
      .poll(() => adb(["shell", `if test -e ${remote}; then echo exists; fi`]))
      .toBe("");
    await expect
      .poll(() => adb(["shell", "ls -A /sdcard/Download"]))
      .toBe(downloadsBefore);
    await page.locator("#archive-remove").click();
    await expect(page.locator("#archive-status")).toHaveText("removed");
  } finally {
    clearTimeout(deadline);
    await cdp.detach();
    if (started) await adb(["shell", `rm -f ${remote}`]);
  }
});

test("physical Android refuses an archive under real filesystem pressure and recovers", async ({
  page,
  adb,
}) => {
  const directory = `/sdcard/Download/eb-recovery-pressure-${randomUUID()}`;
  const file = `${directory}/padding.bin`;
  const available = async () => {
    const output = await adb(["shell", "stat", "-f", "-c", "%a:%S", "/sdcard"]);
    const [blocks, size] = z
      .tuple([
        z.coerce.number().int().positive(),
        z.coerce.number().int().positive(),
      ])
      .parse(output.split(":"));
    return z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .parse(blocks * size);
  };
  const before = await available();
  const margin = 768 * 1024 * 1024;
  const reserved = before - margin;
  expect(reserved).toBeGreaterThan(1024 * 1024 * 1024);
  expect(reserved).toBeLessThan(256 * 1024 * 1024 * 1024);
  let created = false;
  let pressured: number;
  try {
    await adb(["shell", "mkdir", directory]);
    created = true;
    // Reserve filesystem blocks without copying a large filler from the host.
    await adb(["shell", "fallocate", "-l", String(reserved), file], 30000);
    expect(await adb(["shell", "stat", "-c", "%s", file])).toBe(
      String(reserved),
    );
    pressured = await available();
    expect(pressured).toBeLessThan(900 * 1024 * 1024);
    expect(pressured).toBeGreaterThan(512 * 1024 * 1024);
    await page.locator("#archive-large").click();
    await expect(page.locator("#archive-status")).toHaveText(
      /^(insufficient-storage|storage-write-failed)$/,
      { timeout: 120000 },
    );
    await expect(page.locator("#archive-save")).toBeHidden();
    expect(
      await page.evaluate(() =>
        localStorage.getItem("eb.recovery.fixture.run"),
      ),
    ).toBeNull();
  } finally {
    if (created) {
      await adb(["shell", "rm", "-f", file]);
      await adb(["shell", "rmdir", directory]);
    }
  }
  const restored = await available();
  expect(restored).toBeGreaterThan(before - 128 * 1024 * 1024);
  await page.locator("#archive-small").click();
  await expect(page.locator("#archive-status")).toHaveText("ready", {
    timeout: 60000,
  });
  await page.locator("#archive-remove").click();
  await expect(page.locator("#archive-status")).toHaveText("removed");
  console.info(
    JSON.stringify({
      proof: "physical-android-storage-pressure",
      availableBefore: before,
      availableUnderPressure: pressured,
      availableAfterCleanup: restored,
      retryPassed: true,
    }),
  );
});
