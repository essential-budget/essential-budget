import type { Page, WebSocketRoute } from "@playwright/test";
type Frame = {
  topic: string;
  event: string;
  payload: Record<string, unknown>;
  ref: string | null;
  join_ref: string | null;
};
function parseFrame(input: unknown): Frame {
  if (
    typeof input !== "object" ||
    input === null ||
    !("topic" in input) ||
    typeof input.topic !== "string" ||
    !("event" in input) ||
    typeof input.event !== "string" ||
    !("ref" in input) ||
    (typeof input.ref !== "string" && input.ref !== null) ||
    !("payload" in input) ||
    typeof input.payload !== "object" ||
    input.payload === null ||
    Array.isArray(input.payload)
  )
    throw new Error("Invalid synthetic protocol frame");
  const join = "join_ref" in input ? input.join_ref : null;
  if (join !== null && typeof join !== "string")
    throw new Error("Invalid synthetic join reference");
  return {
    topic: input.topic,
    event: input.event,
    ref: input.ref,
    join_ref: join,
    payload: Object.fromEntries(Object.entries(input.payload)),
  };
}
/** A local protocol peer, never a managed-service authorization substitute. */
export async function routeSyntheticRealtime(
  page: Pick<Page, "routeWebSocket">,
) {
  const channels = new Map<WebSocketRoute, Set<string>>();
  const frames: Frame[] = [];
  await page.routeWebSocket(/wss:\/\/[^/]+\.supabase\.co\//, (socket) => {
    channels.set(socket, new Set());
    socket.onClose(() => {
      channels.delete(socket);
    });
    socket.onMessage((raw) => {
      if (typeof raw !== "string")
        throw new Error("Unexpected binary fixture message");
      const frame = parseFrame(JSON.parse(raw));
      frames.push(frame);
      if (frame.event === "phx_join") {
        const config = frame.payload.config;
        if (
          typeof config !== "object" ||
          config === null ||
          !("private" in config) ||
          config.private !== true ||
          typeof frame.payload.access_token !== "string"
        )
          throw new Error("Private authenticated join required");
        channels.get(socket)?.add(frame.topic);
      }
      if (frame.event === "phx_leave")
        channels.get(socket)?.delete(frame.topic);
      socket.send(
        JSON.stringify({
          topic: frame.topic,
          event: "phx_reply",
          ref: frame.ref,
          join_ref: frame.join_ref ?? null,
          payload: { status: "ok", response: { postgres_changes: [] } },
        }),
      );
    });
  });
  return {
    frames,
    count: () =>
      [...channels.values()].reduce((sum, topics) => sum + topics.size, 0),
    broadcast(topic: string, event: "change" | "reconcile", payload: unknown) {
      for (const [socket, topics] of channels)
        if (topics.has("realtime:" + topic))
          socket.send(
            JSON.stringify({
              topic: "realtime:" + topic,
              event: "broadcast",
              payload: { event, payload },
              ref: null,
              join_ref: null,
            }),
          );
    },
  };
}
