import {
  rememberedConnectionsSchema,
  type HostedConnection,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import type { BrowserStorage } from "./hosted-auth.js";

const key = "essential-budget:connections:v1";
/** Nonsecret group choices are separate from the SDK's credential storage. */
export function createBrowserConnections(storage: BrowserStorage) {
  function read() {
    const raw = storage.getItem(key);
    if (raw === null)
      return rememberedConnectionsSchema.parse({
        selectedId: null,
        connections: [],
      });
    if (raw.length > 1024 * 1024) throw platformError("invalid_input");
    return rememberedConnectionsSchema.parse(JSON.parse(raw) as unknown);
  }
  return {
    read,
    remember(connection: HostedConnection) {
      const current = read();
      const connections = current.connections.filter(
        (entry) =>
          entry.id !== connection.id &&
          entry.projectReference !== connection.projectReference,
      );
      const next = rememberedConnectionsSchema.parse({
        selectedId: connection.id,
        connections: [...connections, connection],
      });
      storage.setItem(key, JSON.stringify(next));
      return next;
    },
    clearSelection() {
      const current = read();
      storage.setItem(key, JSON.stringify({ ...current, selectedId: null }));
    },
  };
}
export type BrowserConnections = ReturnType<typeof createBrowserConnections>;
