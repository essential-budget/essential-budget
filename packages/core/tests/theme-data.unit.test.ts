import { describe, expect, it } from "vitest";
import { requireThemeData, themeStylePresetSchema } from "../src/theme-data.js";
import { themeDataFixture } from "./theme-data-fixture.js";

describe("versioned retained theme data", () => {
  it("preserves complete independent variants and optional absence without defaults", () => {
    const input = themeDataFixture();
    input.dark.colors.primary = " #ABCDEF ";
    const before = JSON.stringify(input);
    const result = requireThemeData(input);
    expect(result).toEqual(input);
    expect(result).not.toBe(input);
    expect(result.light).not.toBe(result.dark);
    expect(Object.hasOwn(result.light.colors, "palette")).toBe(false);
    expect(Object.hasOwn(result.dark.typography, "bodySize")).toBe(false);
    expect(JSON.stringify(input)).toBe(before);
  });
  it("retains all optional colors, grid values and fractional typography bounds", () => {
    const input = themeDataFixture();
    for (const variant of [input.light, input.dark]) {
      Object.assign(variant.colors, {
        disabled: "gray",
        disabledContrast: "white",
        income: "green",
        palette: Array<string>(8).fill("#abcd"),
      });
      Object.assign(variant.typography, {
        headingSize: 75,
        bodySize: 125,
        headingWeight: 100.125,
        bodyWeight: 900,
      });
      Object.assign(variant.grid, {
        row: "#abc",
        rowBorder: "black",
        col: "transparent",
        colBorder: "rgba(0,0,0,.2)",
      });
    }
    expect(requireThemeData(input)).toEqual(input);
    input.dark.colors.palette = Array<string>(12).fill("blue");
    expect(requireThemeData(input)).toEqual(input);
  });
  it("rejects unknown, missing, null and executable nested values", () => {
    const theme = themeDataFixture();
    const values: unknown[] = [
      null,
      [],
      {},
      { ...theme, version: 2 },
      { ...theme, version: "1" },
      { ...theme, light: null },
      { ...theme, dark: undefined },
      { ...theme, stylesheet: "body{}" },
    ];
    for (const part of ["colors", "typography", "grid"] as const) {
      values.push(
        { ...theme, light: { ...theme.light, [part]: null } },
        {
          ...theme,
          dark: { ...theme.dark, [part]: { ...theme.dark[part], extra: "x" } },
        },
      );
    }
    for (const key of Object.keys(theme.light.colors)) {
      values.push({
        ...theme,
        light: {
          ...theme.light,
          colors: { ...theme.light.colors, [key]: null },
        },
      });
    }
    for (const color of [
      null,
      "red; background:url(https://example.invalid)",
      [],
    ])
      values.push({
        ...theme,
        light: { ...theme.light, grid: { ...theme.light.grid, rowAlt: color } },
      });
    for (const font of ["Arial\n", "Arial;", "a".repeat(51), null])
      values.push({
        ...theme,
        dark: {
          ...theme.dark,
          typography: { ...theme.dark.typography, heading: font },
        },
      });
    for (const palette of [
      null,
      Array<string>(7).fill("red"),
      Array<string>(13).fill("red"),
      [...Array<string>(7).fill("red"), "var(--color)"],
    ])
      values.push({
        ...theme,
        dark: { ...theme.dark, colors: { ...theme.dark.colors, palette } },
      });
    for (const value of values)
      expect(() => requireThemeData(value)).toThrow("invalid_input");
  });
  it("enforces typography ranges and strict optional types", () => {
    for (const [key, minimum, maximum] of [
      ["headingSize", 75, 125],
      ["bodySize", 75, 125],
      ["headingWeight", 100, 900],
      ["bodyWeight", 100, 900],
    ] as const) {
      for (const value of [minimum, maximum, minimum + 0.125]) {
        const theme = themeDataFixture();
        theme.light.typography[key] = value;
        expect(requireThemeData(theme)).toEqual(theme);
      }
      for (const value of [
        null,
        String(minimum),
        minimum - 0.001,
        maximum + 0.001,
        NaN,
        Infinity,
        -Infinity,
      ]) {
        const theme = themeDataFixture();
        expect(() =>
          requireThemeData({
            ...theme,
            light: {
              ...theme.light,
              typography: { ...theme.light.typography, [key]: value },
            },
          }),
        ).toThrow("invalid_input");
      }
    }
  });
  it("retains all twenty style presets and rejects freeform or normalized names", () => {
    expect(themeStylePresetSchema.options).toHaveLength(20);
    for (const value of themeStylePresetSchema.options)
      expect(themeStylePresetSchema.parse(value)).toBe(value);
    for (const value of [
      null,
      "",
      "classic ",
      "candy-pink",
      "CLASSIC",
      "custom",
      "<style>",
    ])
      expect(themeStylePresetSchema.safeParse(value).success).toBe(false);
  });
});
