import { expect } from "@playwright/test";
import { test, origins, external } from "./pwa-app-fixture.js";
import {
  loadWithCleanup,
  readArchiveIndex,
  seedArchive,
  stopArchiveSeed,
  archiveExists,
  foreignBytes,
  removeSyntheticForeignFile,
} from "./archive-maintenance-fixture.js";
declare const navigator: { serviceWorker: { controller: object | null } };
for (const locale of ["en-US", "es-ES"] as const)
  test.describe(`startup archive cleanup ${locale}`, () => {
    test.use({ locale });
    test("reclaims indexed and marker-only abandoned encrypted work after reload", async ({
      page,
      context,
    }) => {
      const origin = origins.get(context)!;
      await loadWithCleanup(page, () => page.goto(origin));
      const indexed = await seedArchive(page, { indexed: true, names: 600 }),
        orphan = await seedArchive(page);
      expect(await archiveExists(page, indexed.directory)).toBe(true);
      expect(await archiveExists(page, orphan.directory)).toBe(true);
      await loadWithCleanup(page, () => page.reload());
      expect(await archiveExists(page, indexed.directory)).toBe(false);
      expect(await archiveExists(page, orphan.directory)).toBe(false);
      expect(await readArchiveIndex(page, indexed.job.id)).toEqual({
        job: null,
        name: null,
      });
      expect(external.get(context)).toEqual([]);
    });
    test("uses the installed PWA cleanup Worker while offline", async ({
      page,
      context,
    }) => {
      const origin = origins.get(context)!;
      await loadWithCleanup(page, () => page.goto(origin));
      await page.waitForFunction(() =>
        Boolean(navigator.serviceWorker.controller),
      );
      const abandoned = await seedArchive(page, { indexed: true, names: 600 });
      await context.setOffline(true);
      try {
        await loadWithCleanup(page, () => page.reload());
        expect(await archiveExists(page, abandoned.directory)).toBe(false);
        expect(await readArchiveIndex(page, abandoned.job.id)).toEqual({
          job: null,
          name: null,
        });
      } finally {
        await context.setOffline(false);
      }
      expect(external.get(context)).toEqual([]);
    });
    test("preserves another tab's active archive then reclaims it after its Worker terminates", async ({
      page,
      context,
    }) => {
      const origin = origins.get(context)!;
      await loadWithCleanup(page, () => page.goto(origin));
      const other = await context.newPage();
      try {
        await loadWithCleanup(other, () => other.goto(origin));
        const held = await seedArchive(other, { held: true, indexed: true });
        await loadWithCleanup(page, () => page.reload());
        expect(await archiveExists(page, held.directory)).toBe(true);
        expect(
          await page.locator("ion-toast").filter({ visible: true }).count(),
        ).toBe(0);
        await stopArchiveSeed(other);
        await loadWithCleanup(page, () => page.reload());
        expect(await archiveExists(page, held.directory)).toBe(false);
      } finally {
        await other.close();
      }
      expect(external.get(context)).toEqual([]);
    });
    test("preserves unverified contents and offers localized bounded retry", async ({
      page,
      context,
    }) => {
      const origin = origins.get(context)!;
      await loadWithCleanup(page, () => page.goto(origin));
      const foreign = await seedArchive(page, { foreign: true, indexed: true });
      await loadWithCleanup(page, () => page.reload());
      await expect(
        page.getByText(
          locale === "en-US"
            ? /Some temporary files could not be verified/
            : /Algunos archivos temporales no se pudieron verificar/,
        ),
      ).toBeVisible();
      expect(await foreignBytes(page, foreign.directory)).toBe(
        "preserve synthetic foreign bytes",
      );
      const retry = page.getByRole("button", {
        name: locale === "en-US" ? "Try again" : "Reintentar",
        exact: true,
      });
      await loadWithCleanup(page, () => retry.click());
      expect(await foreignBytes(page, foreign.directory)).toBe(
        "preserve synthetic foreign bytes",
      );
      await removeSyntheticForeignFile(page, foreign.directory);
      await loadWithCleanup(page, () => retry.click());
      expect(await archiveExists(page, foreign.directory)).toBe(false);
      await expect(retry).toHaveCount(0);
      expect(external.get(context)).toEqual([]);
    });
  });
