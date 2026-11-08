import { openBrowserExportArchive } from "./browser-export-archive.js";
import { writePortableBudgetExport } from "./portable-budget-export.js";
import type { ArchiveJobEnvironment } from "./browser-archive-job-ports.js";

/** Dedicated-Worker owner for a completely verified captured budget archive.
 * Keep this owner alive through delivery; always terminate its Worker on failure
 * or final disposal. Pending cleanup remains discoverable by a later sweep. */
export function openBrowserPortableExport(
  environment: ArchiveJobEnvironment,
  jobInput: unknown,
  input: Omit<Parameters<typeof writePortableBudgetExport>[0], "append">,
  lifetime: AbortSignal,
) {
  return openBrowserExportArchive({
    environment,
    job: jobInput,
    held: input.held,
    lifetime,
    ...(input.progress ? { progress: input.progress } : {}),
    compose: (held, writer) =>
      writePortableBudgetExport({ ...input, held, append: writer.append }),
  });
}
