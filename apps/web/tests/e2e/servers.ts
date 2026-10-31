// Dedicated loopback ports keep browser fixtures separate from Vite defaults.
export const browserTestPorts = {
  web: 18473,
  desktop: 18474,
  development: 18475,
} as const;

export const browserTestOrigins = {
  web: `http://127.0.0.1:${browserTestPorts.web}`,
  desktop: `http://127.0.0.1:${browserTestPorts.desktop}`,
  development: `http://127.0.0.1:${browserTestPorts.development}`,
} as const;

// The dedicated browser command never starts or requires a desktop build.
const selection = process.env.EB_BROWSER_RUNTIME;
if (selection !== undefined && selection !== "web")
  throw new Error("Unknown browser runtime selection");
export const browserTestTargets =
  selection === "web"
    ? [["web", browserTestOrigins.web] as const]
    : [
        ["web", browserTestOrigins.web] as const,
        ["desktop", browserTestOrigins.desktop] as const,
      ];
