import { describe, expect, it } from "vitest";
import {
  appearanceColorSchema,
  fontFamilyNameSchema,
  isAppearanceColor,
  namedAppearanceColors,
} from "../src/appearance-values.js";

describe("retained appearance values", () => {
  it("retains every named color, case and surrounding whitespace without object-prototype names", () => {
    expect(namedAppearanceColors).toHaveLength(149);
    expect(new Set(namedAppearanceColors).size).toBe(149);
    for (const name of namedAppearanceColors) {
      const value = ` \t${name.toUpperCase()}\r\n`;
      expect(appearanceColorSchema.parse(value)).toBe(value);
    }
    for (const name of [
      "constructor",
      "__proto__",
      "toString",
      "hasOwnProperty",
    ])
      expect(isAppearanceColor(name)).toBe(false);
  });
  it.each([
    "#abc",
    "#aBcD",
    "#012345",
    "#01234567",
    "  #FEDCBA98\n",
    "rgb(0, 255, 1)",
    "rgba(255, 0, 0)",
    "rgb(100%,0%,50%,50%)",
    "rgba(0,0,0,.12345678901234567890)",
    "rgba(0,0,0,1)",
    "rgba(0,0,0,100%)",
    "rgba(0,0,0,0)",
    "rgba(0,0,0,.0%)",
    "RGB(\n0,\t1,2\r)",
    "hsl(360,100%,0%)",
    "hsla(0,0%,100%)",
    "hsl(180.12345678901234567890,99.999999999999999999%,0.5%)",
    "hsla(180,50%,50%,.5)",
    "hsl(0,0%,0%,50%)",
  ])("accepts exact supported color %s", (value) => {
    expect(appearanceColorSchema.parse(value)).toBe(value);
  });
  it.each([
    "",
    "#12",
    "#12345",
    "#1234567",
    "#123456789",
    "#ggg",
    "red; color:blue",
    "var(--color)",
    "url(https://example.invalid/a)",
    "currentColor",
    "inherit",
    "blacK",
    "İNDIGO",
    "hsl(0,0%,.5%)",
    "rgb()",
    "rgb(0,0)",
    "rgb(0,0,0,0,0)",
    "rgb(0 0 0)",
    "rgb(0,0,0)/x",
    "rgb(0,0,0)\nx",
    "rgb(256,0,0)",
    "rgb(0,256,0)",
    "rgb(0,0,256)",
    "rgb(101%,0%,0%)",
    "rgb(0%,0,0)",
    "rgb(0,0%,0)",
    "rgb(0%,0%,0)",
    "rgb(-1,0,0)",
    "rgb(0.5,0,0)",
    "rgba(0,0,0,.)",
    "rgba(0,0,0,0.1.2)",
    "rgba(0,0,0,1.)",
    "rgba(0,0,0,1.00000000000000000001)",
    "rgba(0,0,0,100.000000000000000001%)",
    "rgba(0,0,0,-.1)",
    "rgba(0,0,0,)",
    "hsl(360.000000000000000001,0%,0%)",
    "hsl(0%,0%,0%)",
    "hsl(0,101%,0%)",
    "hsl(0,0%,101%)",
    "hsl(0,0,0%)",
    "hsl(0,0%,0)",
    "hsl(0,0%,0%,2)",
    "hsl(0,0%,0%,101%)",
    "hsl(0,0%,0%,1..0)",
    "hsl(-1,0%,0%)",
    "hsl(0,0%,0%);x{}",
  ])("refuses malformed, out-of-range or executable color %s", (value) => {
    expect(isAppearanceColor(value)).toBe(false);
    expect(appearanceColorSchema.safeParse(value).success).toBe(false);
  });
  it("uses CSS whitespace rather than broader text whitespace", () => {
    for (const space of ["\t", "\n", "\f", "\r", " "]) {
      for (const value of [
        space + "RED" + space,
        "rgb(" + space + "0" + space + ",0,0)",
      ])
        expect(isAppearanceColor(value)).toBe(true);
    }
    for (const space of [
      "\v",
      "\u00a0",
      "\u1680",
      "\u2000",
      "\u2028",
      "\u2029",
      "\u202f",
      "\u205f",
      "\u3000",
      "\ufeff",
    ]) {
      for (const value of [
        space + "red" + space,
        "rgb(" + space + "0" + space + ",0,0)",
      ])
        expect(isAppearanceColor(value)).toBe(false);
    }
  });
  it("retains safe font-family names without accepting CSS escapes or line endings", () => {
    for (const value of [
      "Open Sans",
      "Press Start 2P",
      "system-ui",
      "-",
      " ",
      "a".repeat(50),
    ])
      expect(fontFamilyNameSchema.parse(value)).toBe(value);
    for (const value of [
      "",
      "a".repeat(51),
      "Inter\n",
      "Inter\r",
      "Inter\r\n",
      "Inter;",
      "Inter'",
      'Inter"',
      "Inter\\",
      "Inter{}",
      "Inter()",
      "Inter<>",
      "Inter\t",
      "á",
      "🌲",
      "a\0",
    ])
      expect(fontFamilyNameSchema.safeParse(value).success).toBe(false);
    expect(appearanceColorSchema.safeParse(null).success).toBe(false);
    expect(fontFamilyNameSchema.safeParse(null).success).toBe(false);
  });
});
