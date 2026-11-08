import { expect, test } from "@playwright/test";
import {
  isAppearanceColor,
  namedAppearanceColors,
} from "../../packages/core/src/appearance-values.js";
declare const CSS: { supports(property: string, value: string): boolean };

test("retained color values are accepted unchanged by the browser CSS parser", async ({
  page,
}) => {
  await page.route("**/*", (route) => route.abort());
  const values = [
    ...namedAppearanceColors.flatMap((name) => [
      name,
      ` \t${name.toUpperCase()}\r\n`,
    ]),
    "#abc",
    "#ABCD",
    "#012345",
    "#01234567",
    "rgb(0,255,1)",
    "rgba(1,2,3)",
    "rgb(100%,0%,10%,.5)",
    "rgba(0,0,0,.12345678901234567890)",
    "hsla(360,100%,0%,100%)",
    "hsl(0,0%,0%,0.5)",
    ...["\t", "\n", "\f", "\r", " "].map(
      (space) => `rgb(${space}0${space},0,0)`,
    ),
  ];
  expect(values.every(isAppearanceColor)).toBe(true);
  expect(
    await page.evaluate(
      (values) => values.map((value) => CSS.supports("color", value)),
      values,
    ),
  ).toEqual(values.map(() => true));
});
test("text whitespace and partial numeric colors fail both retained and browser validation", async ({
  page,
}) => {
  await page.route("**/*", (route) => route.abort());
  const values = [
    ...[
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
    ].flatMap((space) => [`${space}red${space}`, `rgb(${space}0${space},0,0)`]),
    "rgba(0,0,0,1.)",
    "rgba(0,0,0,.)",
    "rgba(0,0,0,.1.2)",
    "rgb(10%,0,0)",
    "red;body{}",
    "#abc\nx",
  ];
  expect(values.map(isAppearanceColor)).toEqual(values.map(() => false));
  expect(
    await page.evaluate(
      (values) => values.map((value) => CSS.supports("color", value)),
      values,
    ),
  ).toEqual(values.map(() => false));
});
