import net from "node:net";
import { syncBuiltinESMExports } from "node:module";
import { isLocalHost, isLocalUrl } from "./policy/network.ts";

// Process-local enforcement installed before test modules; no hosted profile lookup.
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const normalized = Array.isArray(args[0]) ? args[0] : args;
  const options = normalized[0];
  if (options && typeof options === "object") {
    if (!options.path && options.host && !isLocalHost(options.host))
      throw new Error("External network is disabled in local checks");
  } else if (
    (typeof options === "number" || typeof options === "string") &&
    typeof normalized[1] === "string" &&
    !isLocalHost(normalized[1])
  ) {
    throw new Error("External network is disabled in local checks");
  }
  return Reflect.apply(originalConnect, this, args);
};
const originalFetch = globalThis.fetch;
globalThis.fetch = function (input, init) {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (!isLocalUrl(url))
    return Promise.reject(
      new Error("External network is disabled in local checks"),
    );
  return originalFetch(input, init);
};
syncBuiltinESMExports();
