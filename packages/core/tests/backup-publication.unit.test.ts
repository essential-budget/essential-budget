import { describe, expect, it } from "vitest";
import { backupPublicationResultSchema } from "../src/backup-publication.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const published = {
  state: "generation-published",
  generationId: id(1),
  previousGenerationId: null,
  root: { id: id(2), ciphertextBytes: 512, ciphertextSha256: "a".repeat(64) },
};
describe("atomic backup publication replies", () => {
  it("accepts first and replacing publication plus a distinct newer generation", () => {
    expect(backupPublicationResultSchema.parse(published)).toEqual(published);
    expect(
      backupPublicationResultSchema.parse({
        ...published,
        previousGenerationId: id(3),
      }),
    ).toMatchObject({ previousGenerationId: id(3) });
    expect(
      backupPublicationResultSchema.parse({
        state: "generation-superseded",
        generationId: id(1),
        currentGenerationId: id(3),
      }),
    ).toMatchObject({ currentGenerationId: id(3) });
  });
  it("rejects self replacement, forged roots, malformed IDs and extra authority fields", () => {
    for (const input of [
      null,
      { ...published, previousGenerationId: id(1) },
      { ...published, root: { ...published.root, ciphertextBytes: 200 } },
      { ...published, root: { ...published.root, ciphertextSha256: "bad" } },
      { ...published, root: { ...published.root, generationId: id(1) } },
      { ...published, actorId: id(3) },
      { ...published, generationId: "bad" },
      {
        state: "generation-superseded",
        generationId: id(1),
        currentGenerationId: id(1),
      },
      { state: "generation-superseded", generationId: id(1) },
    ])
      expect(backupPublicationResultSchema.safeParse(input).success).toBe(
        false,
      );
  });
  it("keeps current authority and prerequisite refusals distinct", () => {
    for (const state of [
      "lease-lost",
      "cancelled",
      "denied",
      "capture-required",
      "generation-closed",
      "data-required",
      "catalog-required",
      "image-required",
    ])
      expect(backupPublicationResultSchema.parse({ state })).toEqual({ state });
    expect(
      backupPublicationResultSchema.safeParse({ state: "unknown" }).success,
    ).toBe(false);
  });
});
