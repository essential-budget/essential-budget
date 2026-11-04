import { requireThemeData, type ThemeData } from "../src/theme-data.js";

/** Independent synthetic complete theme; optional omissions remain intentional. */
export function themeDataFixture(): ThemeData {
  const variant = {
    colors: {
      primary: "#245",
      primaryContrast: "white",
      primaryShade: "#123456",
      primaryTint: "#abc",
      secondary: "rebeccapurple",
      secondaryContrast: "#fff",
      tertiary: "rgb(10, 20, 30)",
      tertiaryContrast: "#FFFFFF",
      success: "green",
      successContrast: "white",
      warning: "orange",
      warningContrast: "black",
      danger: "red",
      dangerContrast: "white",
      info: "blue",
      infoContrast: "white",
      background: "#ffffff",
      backgroundAlt: "#eee",
      surface: "#fafafa",
      surfaceAlt: "#f1f1f1",
      text: "#222",
      textSecondary: "#444",
      textMuted: "#666",
      textInverse: "#eee",
      border: "#ccc",
      borderLight: "rgba(0, 0, 0, .1)",
      borderFocus: "hsl(210, 80%, 40%)",
    },
    typography: { heading: "Synthetic Heading", body: "system-ui" },
    grid: { rowAlt: "transparent", colAlt: "#1234" },
  };
  return requireThemeData({ version: 1, light: variant, dark: variant });
}
