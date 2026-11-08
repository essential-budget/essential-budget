import { json } from "./mutation-fixture.js";

/** Synthetic database-volume observation; no hosted credential or resource is read. */
export const backupCapacity = `jsonb_build_object('availableBytes',1073741824,'totalBytes',2147483648,'sampledAt',floor(extract(epoch FROM clock_timestamp())*1000))`;
export function startBackupJob(claim: {
  jobId: string;
  claimToken: string;
  claimFence: number;
}) {
  return `public.fn_backup_job(${json({ ...claim, operation: "start" })}||jsonb_build_object('capacity',${backupCapacity}))`;
}

export function backupCapacityMetrics(reference: string, now: number) {
  const dimensions = `supabase_project_ref="${reference}",supabase_identifier="primary",service_type="db"`;
  const volume = `${dimensions},device="synthetic-volume",device_error="",fstype="ext4",mountpoint="/data"`;
  return [
    `node_time_seconds{${dimensions}} ${now / 1000}`,
    `node_filesystem_avail_bytes{${volume}} 1073741824`,
    `node_filesystem_size_bytes{${volume}} 2147483648`,
    `node_filesystem_readonly{${volume}} 0`,
    `node_filesystem_device_error{${volume}} 0`,
    "",
  ].join("\n");
}
