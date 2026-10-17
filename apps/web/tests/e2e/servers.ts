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
