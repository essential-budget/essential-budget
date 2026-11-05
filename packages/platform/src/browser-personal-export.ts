import { openBrowserExportArchive } from "./browser-export-archive.js";
import { openBrowserPartSpool } from "./browser-part-spool.js";
import { writePortablePersonalExport } from "./portable-personal-export.js";
import type { ArchiveJobEnvironment } from "./browser-archive-job-ports.js";

/** Dedicated-Worker personal export. Scratch metadata and final encrypted ZIP
 * share one owner; scratch keys are dropped before final archive verification.
 * Keep the returned owner alive through delivery and always terminate its Worker. */
export function openBrowserPersonalExport(
  environment: ArchiveJobEnvironment,
  jobInput: unknown,
  input: Omit<
    Parameters<typeof writePortablePersonalExport>[0],
    "append" | "spool"
  >,
  lifetime: AbortSignal,
) {
  return openBrowserExportArchive({
    environment,
    job: jobInput,
    held: input.held,
    lifetime,
    ...(input.progress ? { progress: input.progress } : {}),
    async compose(held, writer, job) {
      const spool = await openBrowserPartSpool(job, held.capture.exportId);
      try {
        return await writePortablePersonalExport({
          ...input,
          held,
          append: writer.append,
          spool,
        });
      } finally {
        await spool.dispose();
      }
    },
  });
}
