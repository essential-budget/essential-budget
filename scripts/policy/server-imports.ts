/** Repository-relative paths are normalized by the caller before inspection. */
export function serverImportAllowed(
  importer: string,
  specifier: string,
  target: string | null,
): boolean {
  const server =
    /^@essential-budget\/platform\/server(?:\/|$)/.test(specifier) ||
    target?.startsWith("packages/platform/src/server/") === true;
  if (!server) return true;
  return (
    importer.startsWith("packages/platform/src/server/") ||
    importer.startsWith("packages/platform/tests/") ||
    importer.startsWith("packages/platform/probes/") ||
    importer.startsWith("packages/feasibility/") ||
    importer.startsWith("supabase/functions/")
  );
}
