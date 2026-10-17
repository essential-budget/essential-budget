import { DomainError, minorUnitsSchema } from "./primitives.js";

/** Canonical wire JSON: explicit omissions only; null/empty/array multiplicity survive. */
export function canonicalizeEntity(
  value: unknown,
  excludePaths: readonly (readonly string[])[] = [],
): string {
  function visit(current: unknown, path: readonly string[]): string {
    if (path.length > 64) throw new DomainError("invalid_input");
    if (
      current === null ||
      typeof current === "string" ||
      typeof current === "boolean"
    )
      return JSON.stringify(current);
    if (typeof current === "number")
      return JSON.stringify(minorUnitsSchema.parse(current));
    if (Array.isArray(current)) {
      if (current.length > 10000) throw new DomainError("invalid_input");
      return `[${Array.from(current, (item: unknown, index) => visit(item, [...path, String(index)])).join(",")}]`;
    }
    if (
      typeof current !== "object" ||
      (Object.getPrototypeOf(current) !== Object.prototype &&
        Object.getPrototypeOf(current) !== null)
    )
      throw new DomainError("invalid_input");
    return `{${Object.entries(current)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .filter(
        ([key]) =>
          !excludePaths.some(
            (excluded) =>
              excluded.length === path.length + 1 &&
              excluded.every((part, index) => part === [...path, key][index]),
          ),
      )
      .map(
        ([key, item]: [string, unknown]) =>
          `${JSON.stringify(key)}:${visit(item, [...path, key])}`,
      )
      .join(",")}}`;
  }
  return visit(value, []);
}
export async function hashEntity(
  value: unknown,
  excludePaths: readonly (readonly string[])[] = [],
): Promise<string> {
  const content = `essential-budget:entity:v1\n${canonicalizeEntity(value, excludePaths)}`;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(content),
  );
  return `sha256-v1:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
export const EntityHasher = { hash: hashEntity };
