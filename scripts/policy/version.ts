import { z } from "zod";

const versionSchema = z
  .string()
  .regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
const partSchema = z.number().int().nonnegative().safe();
export function advanceVersion(input: unknown): string {
  const parts = versionSchema
    .parse(input)
    .split(".")
    .map((part) => partSchema.parse(Number(part)));
  const [major, minor, patch] = z
    .tuple([partSchema, partSchema, partSchema])
    .parse(parts);
  return `${major}.${minor}.${partSchema.parse(patch + 1)}`;
}
