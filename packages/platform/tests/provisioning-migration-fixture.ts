import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
export const intent = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Family's group; $1 stays data",
  requestedAt: "2026-11-16T12:00:00.000Z",
  buildId: "a".repeat(64),
};
export const project = {
  reference: "abcdefghijklmnopqrst",
  organizationSlug: intent.organizationSlug,
  name: "essential-budget-" + intent.runId,
  region: intent.region,
  createdAt: intent.requestedAt,
};
export const record = { format: 1, intent, dispatched: true, project };
export const origin = {
  format: 1,
  originId: "00000000-0000-4000-8000-000000000002",
  createdAt: intent.requestedAt,
  intent,
  project,
};
export const credential = { managementToken: "sbp_fc_synthetic_only" };
export const currentProject = {
  ref: project.reference,
  organization_slug: project.organizationSlug,
  name: project.name,
  region: project.region,
  created_at: project.createdAt,
  status: "ACTIVE_HEALTHY",
};
export function migrationBuild(
  sqls = [
    "CREATE TABLE public.migration_probe (id integer);",
    "ALTER TABLE public.migration_probe ADD COLUMN description text;",
  ],
) {
  const sources: Record<string, string> = {};
  const migrations = sqls.map((sql, index) => {
    const id = String(index + 1).padStart(4, "0") + "_probe";
    const file = `supabase/migrations/${id}.sql`;
    sources[file] = sql;
    return {
      id,
      file,
      scope: index === 0 ? "shared" : "hosted",
      sha256: bytesToHex(sha256(new TextEncoder().encode(sql))),
    };
  });
  return {
    buildId: intent.buildId,
    manifest: { format: 1, postgresMajor: 17, migrations },
    sources,
  };
}
