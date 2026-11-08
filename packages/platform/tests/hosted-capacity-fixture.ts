export const capacityNow = 1800000000000;
export const capacityReference = "a".repeat(20);
export const capacityDimensions = `supabase_project_ref="${capacityReference}",supabase_identifier="primary",service_type="db"`;
export const capacityFilesystem = `${capacityDimensions},device="synthetic-volume",device_error="",fstype="ext4",mountpoint="/data"`;
export const capacityMetrics = [
  "# HELP node_filesystem_avail_bytes Available disk bytes",
  `node_filesystem_avail_bytes{${capacityFilesystem}} 8.05306368e+08`,
  `node_filesystem_size_bytes{${capacityFilesystem}} 1.073741824e+09`,
  `node_filesystem_readonly{${capacityFilesystem}} 0`,
  `node_filesystem_device_error{${capacityFilesystem}} 0`,
  `node_time_seconds{${capacityDimensions}} ${capacityNow / 1000}`,
  'unrelated_metric{kind="fixture"} NaN',
  "",
].join("\n");
