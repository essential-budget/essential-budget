import { describe, expect, it } from "vitest";
import {
  onboardingCategories,
  onboardingCategorySchema,
  onboardingCategoryVersion,
} from "../src/onboarding-categories.js";

describe("shared localized onboarding chart", () => {
  it("preserves one ordered two-level chart with complete names in both languages", () => {
    expect(onboardingCategoryVersion).toBe(1);
    const english = onboardingCategories("en");
    const spanish = onboardingCategories("es");
    expect(english).toHaveLength(44);
    expect(spanish).toHaveLength(44);
    expect(
      spanish.map(({ key, parentKey, type, iconName }) => ({
        key,
        parentKey,
        type,
        iconName,
      })),
    ).toEqual(
      english.map(({ key, parentKey, type, iconName }) => ({
        key,
        parentKey,
        type,
        iconName,
      })),
    );
    for (const rows of [english, spanish]) {
      expect(new Set(rows.map((row) => row.key)).size).toBe(44);
      expect(
        new Set(rows.map((row) => row.name.toLocaleLowerCase())).size,
      ).toBe(44);
      expect(rows.filter((row) => row.parentKey === null)).toHaveLength(18);
      for (const [position, row] of rows.entries()) {
        expect(onboardingCategorySchema.parse(row)).toEqual(row);
        expect(row.sortOrder).toBe(String(position));
        if (row.parentKey !== null) {
          const parent = rows.find(
            (candidate) => candidate.key === row.parentKey,
          );
          expect(parent).toMatchObject({ parentKey: null, type: row.type });
          expect(Number(parent!.sortOrder)).toBeLessThan(position);
        }
      }
    }
    expect(english[0]?.name).toBe("Income");
    expect(spanish[0]?.name).toBe("Ingresos");
    expect(english.at(-1)?.name).toBe("Savings");
    expect(spanish.at(-1)?.name).toBe("Ahorros");
  });
  it("returns fresh immutable rows and refuses unsupported language input", () => {
    const first = onboardingCategories("en");
    const next = onboardingCategories("en");
    expect(first).not.toBe(next);
    expect(first[0]).not.toBe(next[0]);
    expect(Object.isFrozen(first)).toBe(true);
    expect(first.every(Object.isFrozen)).toBe(true);
    for (const input of [null, "", "fr", "EN", { language: "en" }])
      expect(() => onboardingCategories(input)).toThrow();
  });
});
