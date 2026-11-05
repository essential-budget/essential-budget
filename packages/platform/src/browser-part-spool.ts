import {
  createPortablePartSpool,
  type PortablePartSpool,
} from "./portable-part-spool.js";
import type { openBrowserArchiveJob } from "./browser-archive-job.js";

/** One encrypted scratch file shares the archive job's exclusive owner and cleanup.
 * Dispose this reader before final job disposal; only the owning Worker holds its key. */
export async function openBrowserPartSpool(
  job: Awaited<ReturnType<typeof openBrowserArchiveJob>>,
  generationId: string,
): Promise<Omit<PortablePartSpool, "dispose"> & { dispose(): Promise<void> }> {
  const writer = await job.openWriter("parts.bin");
  let source: Awaited<ReturnType<typeof job.openSource>> | undefined;
  try {
    const spool = await createPortablePartSpool({
      generationId,
      signal: job.signal,
      storage: {
        async append(bytes, signal) {
          await writer.append(bytes, signal);
        },
        async seal(signal) {
          await writer.seal(signal);
          source = await job.openSource("parts.bin");
          return source;
        },
      },
    });
    return Object.freeze({
      ...spool,
      async dispose() {
        spool.dispose();
        try {
          await source?.dispose();
        } finally {
          await writer.dispose();
        }
      },
    });
  } catch (error) {
    await writer.dispose();
    throw error;
  }
}
