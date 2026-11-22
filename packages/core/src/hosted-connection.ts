import { z } from "zod";
import { uuidSchema } from "./primitives.js";

/** Remembered connection metadata contains a public key, never a server secret. */
export const hostedConnectionSchema = z.strictObject({
  id: uuidSchema,
  name: z.string().trim().min(1).max(120),
  projectReference: z.string().regex(/^[a-z]{20}$/),
  publishableKey: z
    .string()
    .max(512)
    .regex(/^sb_publishable_[A-Za-z0-9_-]{20,}$/),
});
export type HostedConnection = z.infer<typeof hostedConnectionSchema>;
export const passwordSignInSchema = z.strictObject({
  email: z.string().trim().pipe(z.email().max(254)),
  password: z.string().min(1).max(1024),
});

const rememberedSchema = z
  .strictObject({
    selectedId: uuidSchema.nullable(),
    connections: z.array(hostedConnectionSchema),
  })
  .refine(
    (value) =>
      new Set(value.connections.map((entry) => entry.id)).size ===
      value.connections.length,
  )
  .refine(
    (value) =>
      new Set(value.connections.map((entry) => entry.projectReference)).size ===
      value.connections.length,
  )
  .refine(
    (value) =>
      value.selectedId === null ||
      value.connections.some((entry) => entry.id === value.selectedId),
  );
export const rememberedConnectionsSchema = rememberedSchema;
export type RememberedConnections = z.infer<typeof rememberedConnectionsSchema>;

function secureAppOrigin(url: URL): boolean {
  return (
    url.protocol === "https:" ||
    (url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  );
}

/** Links carry public connection metadata in the fragment, never query parameters. */
export function parseConnectionLink(input: string): HostedConnection {
  const url = new URL(input);
  if (
    !secureAppOrigin(url) ||
    url.username ||
    url.password ||
    url.search ||
    !url.hash.startsWith("#connect=")
  )
    throw new Error("invalid_connection_link");
  const fragment = url.hash.slice("#connect=".length);
  if (fragment.length > 4096) throw new Error("invalid_connection_link");
  return hostedConnectionSchema.parse(
    JSON.parse(decodeURIComponent(fragment)) as unknown,
  );
}
export function connectionAppOrigin(appOrigin: string): string {
  const origin = new URL(appOrigin);
  if (
    !secureAppOrigin(origin) ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    origin.pathname !== "/"
  )
    throw new Error("invalid_connection_origin");
  return origin.origin;
}

export function connectionLink(
  connection: HostedConnection,
  appOrigin: string,
): string {
  return (
    connectionAppOrigin(appOrigin) +
    "/#connect=" +
    encodeURIComponent(JSON.stringify(hostedConnectionSchema.parse(connection)))
  );
}
