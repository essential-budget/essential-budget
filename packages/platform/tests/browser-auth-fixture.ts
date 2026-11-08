import type { BrowserStorage } from "../src/hosted-auth.js";
import { sessionUser } from "./bootstrap-fixture.js";

export const browserConnection = {
  id: "00000000-0000-4000-8000-000000000010",
  name: "Synthetic group",
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
export const browserOrigin = `https://${browserConnection.projectReference}.supabase.co`;
export function authSession(
  reference = browserConnection.projectReference,
  userId = sessionUser,
  sessionId = "00000000-0000-4000-8000-000000000020",
) {
  return {
    access_token:
      "e30." +
      Buffer.from(
        JSON.stringify({
          sub: userId,
          role: "authenticated",
          session_id: sessionId,
          iss: `https://${reference}.supabase.co/auth/v1`,
          aud: "authenticated",
          exp: 4102444800,
        }),
      ).toString("base64url") +
      ".synthetic",
    refresh_token: "synthetic-refresh-token",
    expires_in: 3600,
    expires_at: 4102444800,
    token_type: "bearer",
    user: {
      id: userId,
      email: "member@example.invalid",
      aud: "authenticated",
      role: "authenticated",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-01-01T00:00:00.000Z",
    },
  };
}
export function memoryBrowserStorage(): BrowserStorage & {
  values: Map<string, string>;
} {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}
export function authResponse(url: string, body: unknown, status = 200) {
  const response = new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "x-supabase-api-version": "2024-01-01",
    },
  });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
export function deferredAuth<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
