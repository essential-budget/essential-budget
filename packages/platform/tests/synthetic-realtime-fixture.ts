import { z } from "zod";
import type { WebSocketLike } from "@supabase/realtime-js";
const frameSchema = z.object({
  topic: z.string(),
  event: z.string(),
  payload: z.record(z.string(), z.unknown()),
  ref: z.string().nullable(),
  join_ref: z.string().nullable().optional(),
});
export class SyntheticSocket extends EventTarget implements WebSocketLike {
  static sockets: SyntheticSocket[] = [];
  static respond = true;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  protocol = "";
  binaryType = "arraybuffer";
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: WebSocketLike["onclose"] = null;
  onerror: ((event: Event) => void) | null = null;
  readonly frames: z.infer<typeof frameSchema>[] = [];
  readonly url: string;
  constructor(address: string | URL) {
    super();
    this.url = String(address);
    SyntheticSocket.sockets.push(this);
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.(new Event("open"));
    });
  }
  send(data: string | ArrayBufferLike | Blob | ArrayBufferView) {
    if (typeof data !== "string")
      throw new Error("Unexpected synthetic binary frame");
    const frame = frameSchema.parse(JSON.parse(data));
    this.frames.push(frame);
    if (SyntheticSocket.respond || frame.event === "phx_leave")
      queueMicrotask(() =>
        this.receive({
          topic: frame.topic,
          event: "phx_reply",
          payload: { status: "ok", response: { postgres_changes: [] } },
          ref: frame.ref,
          join_ref: frame.join_ref ?? null,
        }),
      );
  }
  receive(message: unknown) {
    if (this.readyState === 1)
      this.onmessage?.(
        new MessageEvent("message", {
          data: typeof message === "string" ? message : JSON.stringify(message),
        }),
      );
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.(
      Object.assign(new Event("close"), {
        code: 1000,
        reason: "",
        wasClean: true,
      }),
    );
  }
}
