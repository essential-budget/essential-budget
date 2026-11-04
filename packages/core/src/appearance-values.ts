import { Decimal } from "decimal.js";
import { z } from "zod";
import { databaseTextSchema } from "./entity-fields.js";

export const namedAppearanceColors = [
  "aliceblue",
  "antiquewhite",
  "aqua",
  "aquamarine",
  "azure",
  "beige",
  "bisque",
  "black",
  "blanchedalmond",
  "blue",
  "blueviolet",
  "brown",
  "burlywood",
  "cadetblue",
  "chartreuse",
  "chocolate",
  "coral",
  "cornflowerblue",
  "cornsilk",
  "crimson",
  "cyan",
  "darkblue",
  "darkcyan",
  "darkgoldenrod",
  "darkgray",
  "darkgreen",
  "darkgrey",
  "darkkhaki",
  "darkmagenta",
  "darkolivegreen",
  "darkorange",
  "darkorchid",
  "darkred",
  "darksalmon",
  "darkseagreen",
  "darkslateblue",
  "darkslategray",
  "darkslategrey",
  "darkturquoise",
  "darkviolet",
  "deeppink",
  "deepskyblue",
  "dimgray",
  "dimgrey",
  "dodgerblue",
  "firebrick",
  "floralwhite",
  "forestgreen",
  "fuchsia",
  "gainsboro",
  "ghostwhite",
  "gold",
  "goldenrod",
  "gray",
  "green",
  "greenyellow",
  "grey",
  "honeydew",
  "hotpink",
  "indianred",
  "indigo",
  "ivory",
  "khaki",
  "lavender",
  "lavenderblush",
  "lawngreen",
  "lemonchiffon",
  "lightblue",
  "lightcoral",
  "lightcyan",
  "lightgoldenrodyellow",
  "lightgray",
  "lightgreen",
  "lightgrey",
  "lightpink",
  "lightsalmon",
  "lightseagreen",
  "lightskyblue",
  "lightslategray",
  "lightslategrey",
  "lightsteelblue",
  "lightyellow",
  "lime",
  "limegreen",
  "linen",
  "magenta",
  "maroon",
  "mediumaquamarine",
  "mediumblue",
  "mediumorchid",
  "mediumpurple",
  "mediumseagreen",
  "mediumslateblue",
  "mediumspringgreen",
  "mediumturquoise",
  "mediumvioletred",
  "midnightblue",
  "mintcream",
  "mistyrose",
  "moccasin",
  "navajowhite",
  "navy",
  "oldlace",
  "olive",
  "olivedrab",
  "orange",
  "orangered",
  "orchid",
  "palegoldenrod",
  "palegreen",
  "paleturquoise",
  "palevioletred",
  "papayawhip",
  "peachpuff",
  "peru",
  "pink",
  "plum",
  "powderblue",
  "purple",
  "rebeccapurple",
  "red",
  "rosybrown",
  "royalblue",
  "saddlebrown",
  "salmon",
  "sandybrown",
  "seagreen",
  "seashell",
  "sienna",
  "silver",
  "skyblue",
  "slateblue",
  "slategray",
  "slategrey",
  "snow",
  "springgreen",
  "steelblue",
  "tan",
  "teal",
  "thistle",
  "tomato",
  "transparent",
  "turquoise",
  "violet",
  "wheat",
  "white",
  "whitesmoke",
  "yellow",
  "yellowgreen",
] as const;
const named = new Set<string>(namedAppearanceColors);
const integerChannel = /^[0-9]{1,3}%?$/;
const hueChannel = /^[0-9]{1,3}(?:\.[0-9]+)?$/;
const percentChannel = /^[0-9]{1,3}(?:\.[0-9]+)?%$/;
const alphaChannel = /^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)%?$/;
function component(value: string, pattern: RegExp, maximum: number): boolean {
  return (
    pattern.test(value) && new Decimal(value.replace(/%$/, "")).lte(maximum)
  );
}
function trimColorWhitespace(value: string): string {
  return value.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "");
}
/** Supported retained color forms; never interprets variables, nested expressions or declarations. */
export function isAppearanceColor(value: string): boolean {
  const input = trimColorWhitespace(value).replace(/[A-Z]/g, (letter) =>
    letter.toLowerCase(),
  );
  if (
    named.has(input) ||
    /^#(?:[a-f0-9]{3}|[a-f0-9]{4}|[a-f0-9]{6}|[a-f0-9]{8})$/.test(input)
  )
    return true;
  const match = /^(rgba?|hsla?)\(([\s\S]*)\)$/.exec(input);
  if (!match) return false;
  const parts = match[2]!.split(",").map((part) => trimColorWhitespace(part));
  if (parts.length !== 3 && parts.length !== 4) return false;
  if (match[1]!.startsWith("hsl")) {
    if (
      !component(parts[0]!, hueChannel, 360) ||
      !component(parts[1]!, percentChannel, 100) ||
      !component(parts[2]!, percentChannel, 100)
    )
      return false;
  } else {
    const percentage = parts[0]!.endsWith("%");
    if (
      !parts
        .slice(0, 3)
        .every(
          (part) =>
            part.endsWith("%") === percentage &&
            component(part, integerChannel, percentage ? 100 : 255),
        )
    )
      return false;
  }
  return (
    parts.length === 3 ||
    component(parts[3]!, alphaChannel, parts[3]!.endsWith("%") ? 100 : 1)
  );
}
export const appearanceColorSchema =
  databaseTextSchema.refine(isAppearanceColor);
export const fontFamilyNameSchema = z
  .string()
  .min(1)
  .max(50)
  .refine((value) => !/[^A-Za-z0-9 -]/.test(value));
