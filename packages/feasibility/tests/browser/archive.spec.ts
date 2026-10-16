import { expect } from "@playwright/test";
import { test } from "./fixture.js";
import { spawnSync } from "node:child_process";
import { stat, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { observeBrowserMemory } from "./memory.js";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

for (const [label, plaintextBytes] of [
  ["128 MiB", 128 * 1024 * 1024],
  ["near-1 GB", 1_000_000_000],
] as const) {
  test(`streams ${label} through OPFS and the browser download`, async ({
    page,
    context,
  }) => {
    const browser = context.browser();
    if (!browser)
      throw new Error("Browser process unavailable for measurement");
    const disk = await statfs(tmpdir());
    expect(
      disk.bavail * disk.bsize,
      "Two archive copies and scratch margin are required",
    ).toBeGreaterThan(plaintextBytes * 2 + 512 * 1024 * 1024);
    const memory = await observeBrowserMemory(browser);
    const started = Date.now();
    try {
      await page
        .getByRole("button", { name: `Prepare ${label} archive` })
        .click();
      await expect(page.locator("#archive-status")).toHaveText("ready", {
        timeout: 60000,
      });
      const bytes = Number(
        await page.locator("#archive-status").getAttribute("data-bytes"),
      );
      const pending = page.waitForEvent("download");
      await page.getByRole("link", { name: "Save synthetic archive" }).click();
      const download = await pending;
      try {
        const path = await download.path();
        if (!path)
          throw new Error("Browser did not produce a downloaded archive");
        expect((await stat(path)).size).toBe(bytes);
        expect(bytes).toBeGreaterThan(plaintextBytes);
        // Independent ZIP parser streams CRC checks; it never expands the archive in memory.
        const verified = spawnSync(
          "python3",
          [
            "-c",
            "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert set(z.namelist())=={'key.age','00000001.age'}; assert z.testzip() is None; assert all(z.open(name).read(22)==b'age-encryption.org/v1\\n' for name in z.namelist())",
            path,
          ],
          { timeout: 30000 },
        );
        expect(verified.status).toBe(0);
        console.info(
          JSON.stringify({
            proof: "browser-opfs-download",
            bytes,
            zipCrcVerified: true,
            elapsedMs: Date.now() - started,
            ...(await memory.stop()),
          }),
        );
        const pendingCanceled = page.waitForEvent("download");
        await page
          .getByRole("link", { name: "Save synthetic archive" })
          .click();
        const canceled = await pendingCanceled;
        await canceled.cancel();
        expect(await canceled.failure()).toBe("canceled");
        // Failed downloads expose no saved artifact; context teardown removes temporary data.
        await page
          .getByRole("button", { name: "Remove saved fixture" })
          .click();
        await expect(page.locator("#archive-status")).toHaveText("removed");
      } finally {
        await download.delete();
      }
    } finally {
      await memory.stop();
    }
  });
}

test("cancels a streaming archive and removes its partial OPFS directory", async ({
  page,
}) => {
  const identity = "00000000-0000-4000-8000-000000000004";
  await page.goto("about:blank");
  await page.goto(`/#${identity}`);
  await page.getByRole("button", { name: "Prepare near-1 GB archive" }).click();
  await expect(page.locator("#fixture-prepare-count")).toHaveText(
    "Prepare click count: 1",
  );
  await expect(page.locator("#archive-status")).toHaveText("streaming", {
    timeout: 60000,
  });
  await expect
    .poll(async () =>
      Number(await page.locator("#archive-status").getAttribute("data-bytes")),
    )
    .toBeGreaterThan(0);
  const run = await page.locator("#archive-status").getAttribute("data-run");
  if (!run) throw new Error("Missing disposable archive identity");
  await page
    .getByRole("button", { name: "Cancel archive", exact: true })
    .click();
  await expect(page.locator("#archive-status")).toHaveText("canceled");
  expect(
    await page.evaluate(async (run) => {
      const root = await navigator.storage.getDirectory();
      const directory = await root.getDirectoryHandle("eb-recovery-fixture");
      try {
        await directory.getDirectoryHandle(run);
        return false;
      } catch (error) {
        return error instanceof DOMException && error.name === "NotFoundError";
      }
    }, run),
  ).toBe(true);
  await expect(
    page.getByRole("link", { name: "Save synthetic archive" }),
  ).toBeHidden();
  await page.getByRole("button", { name: "Inspect fixture storage" }).click();
  await expect(page.locator("#fixture-storage")).toHaveText(
    "Fixture storage: entries=0; marker=absent",
  );
  await page.getByRole("button", { name: "Prepare 128 MiB archive" }).click();
  await expect(page.locator("#archive-status")).toHaveText("ready", {
    timeout: 60000,
  });
  expect(
    await page.locator("#archive-status").getAttribute("data-error"),
  ).toBeNull();
  await expect(page.locator("#fixture-prepare-count")).toHaveText(
    "Prepare click count: 2",
  );
  await expect(
    page.getByRole("link", { name: "Save synthetic archive" }),
  ).toHaveAttribute("download", `synthetic-recovery-${identity}.zip`);
  await page.getByRole("button", { name: "Remove saved fixture" }).click();
  await expect(page.locator("#archive-status")).toHaveText("removed");
  await expect(page.locator("#fixture-remove-count")).toHaveText(
    "Remove click count: 1",
  );
  await page.getByRole("button", { name: "Inspect fixture storage" }).click();
  await expect(page.locator("#fixture-storage")).toHaveText(
    "Fixture storage: entries=0; marker=absent",
  );
});

test("refuses a browser quota smaller than the archive without producing a download", async ({
  page,
  context,
}) => {
  const session = await context.newCDPSession(page);
  await session.send("Storage.overrideQuotaForOrigin", {
    origin: "http://127.0.0.1:4175",
    quotaSize: 1024 * 1024,
  });
  try {
    await page.getByRole("button", { name: "Prepare 128 MiB archive" }).click();
    await expect(page.locator("#archive-status")).toHaveText(
      /^(insufficient-storage|storage-write-failed)$/,
    );
    await expect(
      page.getByRole("button", { name: "Cancel archive", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("link", { name: "Save synthetic archive" }),
    ).toBeHidden();
  } finally {
    await session.send("Storage.overrideQuotaForOrigin", {
      origin: "http://127.0.0.1:4175",
    });
    await session.detach();
  }
});

test("rejects corrupted OPFS ciphertext before offering a download and allows retry", async ({
  page,
}) => {
  await page
    .getByRole("button", { name: "Test stored archive corruption" })
    .click();
  await expect(page.locator("#archive-status")).toHaveText("archive-failed", {
    timeout: 60000,
  });
  await expect(page.locator("#archive-status")).toHaveAttribute(
    "data-error",
    "ArchiveCrcError",
  );
  await expect(
    page.getByRole("link", { name: "Save synthetic archive" }),
  ).toBeHidden();
  await page.getByRole("button", { name: "Inspect fixture storage" }).click();
  await expect(page.locator("#fixture-storage")).toHaveText(
    "Fixture storage: entries=0; marker=absent",
  );
  await page.getByRole("button", { name: "Prepare 128 MiB archive" }).click();
  await expect(page.locator("#archive-status")).toHaveText("ready", {
    timeout: 60000,
  });
  await expect(page.locator("#archive-status")).not.toHaveAttribute(
    "data-error",
  );
  await page.getByRole("button", { name: "Remove saved fixture" }).click();
  await expect(page.locator("#archive-status")).toHaveText("removed");
});

test("removes interrupted OPFS staging on page reload before allowing a new archive", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Prepare near-1 GB archive" }).click();
  await expect(page.locator("#archive-status")).toHaveText("streaming", {
    timeout: 60000,
  });
  await expect
    .poll(async () =>
      Number(await page.locator("#archive-status").getAttribute("data-bytes")),
    )
    .toBeGreaterThan(0);
  const run = await page.locator("#archive-status").getAttribute("data-run");
  if (!run) throw new Error("Missing disposable archive identity");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Prepare 128 MiB archive" }),
  ).toBeEnabled();
  expect(
    await page.evaluate(async (run) => {
      const root = await navigator.storage.getDirectory();
      const directory = await root.getDirectoryHandle("eb-recovery-fixture");
      try {
        await directory.getDirectoryHandle(run);
        return false;
      } catch (error) {
        return (
          error instanceof DOMException &&
          error.name === "NotFoundError" &&
          localStorage.getItem("eb.recovery.fixture.run") === null
        );
      }
    }, run),
  ).toBe(true);
});
