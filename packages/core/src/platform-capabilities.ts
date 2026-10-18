import { z } from "zod";
import { platformErrorSchema } from "./errors.js";

export const platformCapabilityNameSchema = z.enum([
  "data",
  "subscriptions",
  "jobs",
  "files",
  "secrets",
  "scheduling",
  "backups",
  "dialogs",
  "platformInfo",
  "notifications",
]);
export type PlatformCapabilityName = z.infer<
  typeof platformCapabilityNameSchema
>;
export const platformCapabilityStateSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("available") }),
  z.strictObject({
    state: z.literal("unavailable"),
    reason: z.enum([
      "not-implemented",
      "unsupported-runtime",
      "not-configured",
    ]),
  }),
  z.strictObject({ state: z.literal("permission-required") }),
  z.strictObject({ state: z.literal("denied") }),
  z.strictObject({
    state: z.literal("error"),
    error: platformErrorSchema.refine((value) => value.code === "retry_later"),
  }),
]);
export type PlatformCapabilityState = z.infer<
  typeof platformCapabilityStateSchema
>;

// A snapshot is explicit for every capability and grants no resource authority.
export const platformCapabilitiesSchema = z.record(
  platformCapabilityNameSchema,
  platformCapabilityStateSchema,
);
export type PlatformCapabilities = z.infer<typeof platformCapabilitiesSchema>;

export const platformInformationSchema = z.discriminatedUnion("runtime", [
  z.strictObject({
    runtime: z.literal("web"),
    mode: z.literal("hosted"),
    capabilities: platformCapabilitiesSchema,
  }),
  z.strictObject({
    runtime: z.literal("desktop"),
    mode: z.enum(["local", "hosted"]),
    operatingSystem: z.enum(["macos", "windows", "linux"]),
    architecture: z.enum(["x64", "arm64"]),
    capabilities: platformCapabilitiesSchema,
  }),
]);
export type PlatformInformation = z.infer<typeof platformInformationSchema>;
