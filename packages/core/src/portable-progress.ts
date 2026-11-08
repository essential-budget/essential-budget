import { z } from "zod";
import { DomainError, countSchema, uuidSchema } from "./primitives.js";
import {
  matchesPortablePage,
  portableEntityKindSchema,
  portablePageLinkSchema,
  type PortableManifest,
  type PortablePage,
} from "./portable-manifest.js";

export const portableProgressSchema = z.strictObject({
  generationId: uuidSchema,
  nextPage: portablePageLinkSchema.nullable(),
  nextPosition: countSchema.positive(),
  pages: countSchema,
  parts: countSchema,
  images: countSchema,
  contents: z.partialRecord(portableEntityKindSchema, countSchema),
  bytes: z.partialRecord(portableEntityKindSchema, countSchema),
});
export type PortableProgress = z.infer<typeof portableProgressSchema>;

/** Bounded summary only. Unique part/object IDs belong in persistent staging. */
export function startPortableProgress(
  manifest: PortableManifest,
): PortableProgress {
  return {
    generationId: manifest.generationId,
    nextPage: { ...manifest.firstPage },
    nextPosition: 1,
    pages: 0,
    parts: 0,
    images: 0,
    contents: {},
    bytes: {},
  };
}

export function advancePortableProgress(
  manifest: PortableManifest,
  progress: PortableProgress,
  page: PortablePage,
): PortableProgress {
  if (
    progress.generationId !== manifest.generationId ||
    progress.nextPage === null ||
    progress.nextPosition !== progress.pages + 1 ||
    !matchesPortablePage(manifest, page, {
      id: progress.nextPage.id,
      position: progress.nextPosition,
    })
  )
    throw new DomainError("invalid_input");
  const next = {
    generationId: progress.generationId,
    nextPage: page.nextPage === null ? null : { ...page.nextPage },
    nextPosition: progress.nextPosition + 1,
    pages: progress.pages + 1,
    parts: progress.parts + page.parts.length,
    images: progress.images,
    contents: { ...progress.contents },
    bytes: { ...progress.bytes },
  };
  for (const part of page.parts) {
    if (part.kind === "image") next.images++;
    else {
      if (part.offset !== (next.bytes[part.entity] ?? 0))
        throw new DomainError("invalid_input");
      next.bytes[part.entity] = part.offset + part.plaintextBytes;
      next.contents[part.entity] =
        (next.contents[part.entity] ?? 0) + part.rows;
    }
  }
  if (
    next.parts > manifest.partCount ||
    next.images > manifest.imageCount ||
    !portableProgressSchema.safeParse(next).success ||
    !Object.entries(next.contents).every(([kind, count]) => {
      const expected = Object.entries(manifest.contents).find(
        ([key]) => key === kind,
      );
      return expected !== undefined && count <= expected[1];
    })
  )
    throw new DomainError("invalid_input");
  return next;
}

/** Totals are necessary, not sufficient: require unique IDs, actual bytes and row validation too. */
export function isPortableProgressComplete(
  manifest: PortableManifest,
  progress: PortableProgress,
): boolean {
  return (
    progress.generationId === manifest.generationId &&
    progress.nextPage === null &&
    progress.nextPosition === manifest.pageCount + 1 &&
    progress.pages === manifest.pageCount &&
    progress.parts === manifest.partCount &&
    progress.images === manifest.imageCount &&
    Object.keys(progress.contents).every((kind) =>
      Object.hasOwn(manifest.contents, kind),
    ) &&
    Object.entries(manifest.contents).every(
      ([kind, count]) =>
        (Object.entries(progress.contents).find(([key]) => key === kind)?.[1] ??
          0) === count,
    )
  );
}
