import { reclaimBrowserArchiveJob } from "../src/browser-archive-job-cleanup.js";
import type { ArchiveJobEnvironment } from "../src/browser-archive-job-ports.js";

/** A browser can keep a terminated Worker's lock and open files for a moment after
 * terminate() returns. Cleanup must still complete, within eight spaced attempts. */
export async function reclaimStoppedJob(
  environment: ArchiveJobEnvironment,
  jobId: string,
  signal: AbortSignal = new AbortController().signal,
) {
  let state = await reclaimBrowserArchiveJob(environment, jobId, signal);
  for (let n = 1; n < 8 && (state === "pending" || state === "busy"); n++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 250));
    state = await reclaimBrowserArchiveJob(environment, jobId, signal);
  }
  return state;
}
