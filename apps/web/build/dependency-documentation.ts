import { createHash } from "node:crypto";
import { z } from "zod";

const sha = z.string().regex(/^[a-f0-9]{64}$/);
export const dependencyDocumentationSchema = z.array(
  z.strictObject({
    module: z
      .string()
      .regex(
        /^[a-z0-9][a-z0-9.-]*\/(?:[a-z0-9][a-z0-9.-]*\/)*[a-z0-9][a-z0-9.-]*\.m?js$/,
      ),
    sourceSha256: sha,
    outputSha256: sha,
    links: z
      .array(
        z.strictObject({
          sha256: sha,
          count: z.number().int().positive(),
          target: z
            .string()
            .regex(
              /^https:\/\/(?:www\.npmjs\.com\/package\/[a-z0-9.-]+|cdn\.jsdelivr\.net\/npm\/[a-z0-9.-]+@[0-9.]+\/LICENSE)$/,
            ),
        }),
      )
      .min(1),
  }),
);
export type DependencyDocumentation = z.infer<
  typeof dependencyDocumentationSchema
>;
const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** Exact reviewed upstream bytes only. Replace account-based documentation URLs,
 * preserving every other byte, including executable logic and license notices. */
export function prepareDependencyDocumentation(
  id: string,
  source: string,
  reviews: DependencyDocumentation,
): string | null {
  const review = reviews.find((value) => id.endsWith("/" + value.module));
  if (!review) return null;
  if (digest(source) !== review.sourceSha256)
    throw new Error("Dependency documentation source changed");
  const counts = new Map<string, number>();
  const output = source.replace(
    /https?:\/\/(?:www\.)?github\.com\/[^\s"'`<>*)\\]+/g,
    (url) => {
      const hash = digest(url);
      const link = review.links.find((value) => value.sha256 === hash);
      if (!link) throw new Error("Unreviewed dependency documentation URL");
      counts.set(hash, (counts.get(hash) ?? 0) + 1);
      return link.target;
    },
  );
  if (
    review.links.some((link) => counts.get(link.sha256) !== link.count) ||
    digest(output) !== review.outputSha256
  )
    throw new Error("Dependency documentation output changed");
  return output;
}
