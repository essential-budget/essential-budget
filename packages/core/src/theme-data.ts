import { z } from "zod";
import {
  appearanceColorSchema as color,
  fontFamilyNameSchema as font,
} from "./appearance-values.js";
import { DomainError } from "./primitives.js";

export const themeStylePresetSchema = z.enum([
  "americana",
  "candyPink",
  "christmas",
  "classic",
  "easter",
  "fuchsia",
  "halloween",
  "mechanic",
  "minimal",
  "modern",
  "neon",
  "newyears",
  "playful",
  "primary",
  "professional",
  "rustic",
  "thanksgiving",
  "tropical",
  "tuxedo",
  "vibrant",
]);
export const themeColorsSchema = z.strictObject({
  primary: color,
  primaryContrast: color,
  primaryShade: color,
  primaryTint: color,
  secondary: color,
  secondaryContrast: color,
  tertiary: color,
  tertiaryContrast: color,
  success: color,
  successContrast: color,
  warning: color,
  warningContrast: color,
  danger: color,
  dangerContrast: color,
  info: color,
  infoContrast: color,
  background: color,
  backgroundAlt: color,
  surface: color,
  surfaceAlt: color,
  text: color,
  textSecondary: color,
  textMuted: color,
  textInverse: color,
  border: color,
  borderLight: color,
  borderFocus: color,
  disabled: color.optional(),
  disabledContrast: color.optional(),
  palette: z.array(color).min(8).max(12).optional(),
  income: color.optional(),
});
export const themeTypographySchema = z.strictObject({
  heading: font,
  body: font,
  headingSize: z.number().min(75).max(125).optional(),
  bodySize: z.number().min(75).max(125).optional(),
  headingWeight: z.number().min(100).max(900).optional(),
  bodyWeight: z.number().min(100).max(900).optional(),
});
export const themeGridSchema = z.strictObject({
  row: color.optional(),
  rowAlt: color,
  rowBorder: color.optional(),
  col: color.optional(),
  colAlt: color,
  colBorder: color.optional(),
});
export const themeVariantSchema = z.strictObject({
  colors: themeColorsSchema,
  typography: themeTypographySchema,
  grid: themeGridSchema,
});
export const themeDataSchema = z.strictObject({
  version: z.literal(1),
  light: themeVariantSchema,
  dark: themeVariantSchema,
});
export type ThemeData = z.infer<typeof themeDataSchema>;
export type ThemeStylePreset = z.infer<typeof themeStylePresetSchema>;
export function requireThemeData(value: unknown): ThemeData {
  const parsed = themeDataSchema.safeParse(value);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
