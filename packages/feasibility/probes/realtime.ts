import { z } from "zod";
import {
  assessRealtimeJoin,
  type RealtimeScenario,
} from "../src/realtime-reply.js";
import { projectRefSchema } from "../src/hosted-target.js";

// Nonproduction protocol fixture. Input stays in memory and is never logged.
const inputSchema = z.strictObject({
  projectRef: projectRefSchema,
  publishableKey: z.string().startsWith("sb_publishable_"),
  accessToken: z.string().min(20),
});

try {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  const input = inputSchema.parse(JSON.parse(Buffer.concat(chunks).toString()));
  const scenarios: {
    name: RealtimeScenario;
    private: boolean;
    token: string | null;
  }[] = [
    {
      name: "private-owner",
      private: true,
      token: input.accessToken,
    },
    {
      name: "public-owner",
      private: false,
      token: input.accessToken,
    },
    {
      name: "private-anonymous",
      private: true,
      token: null,
    },
  ];
  for (const scenario of scenarios) {
    const url = new URL(
      `wss://${input.projectRef}.supabase.co/realtime/v1/websocket`,
    );
    url.searchParams.set("apikey", input.publishableKey);
    url.searchParams.set("vsn", "1.0.0");
    const socket = new WebSocket(url);
    console.log(`Realtime ${scenario.name} connecting`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await new Promise<ReturnType<typeof assessRealtimeJoin>>(
        (resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error("Realtime deadline exceeded")),
            15000,
          );
          socket.onopen = () => {
            console.log(`Realtime ${scenario.name} connected`);
            socket.send(
              JSON.stringify({
                topic: "realtime:eb-probe",
                event: "phx_join",
                payload: {
                  config: {
                    broadcast: { ack: true, self: true },
                    presence: { enabled: false },
                    private: scenario.private,
                  },
                  ...(scenario.token ? { access_token: scenario.token } : {}),
                },
                ref: "1",
                join_ref: "1",
              }),
            );
          };
          socket.onerror = () =>
            reject(new Error("Realtime connection failed"));
          socket.onclose = () =>
            reject(new Error("Realtime closed before reply"));
          socket.onmessage = (event) => {
            try {
              if (typeof event.data !== "string")
                throw new Error("Unexpected binary reply");
              const result = assessRealtimeJoin(
                JSON.parse(event.data),
                scenario.name,
              );
              console.log(
                `Realtime ${scenario.name} result ${result.outcome} code ${result.code}`,
              );
              resolve(result);
            } catch {
              reject(new Error("Invalid realtime reply"));
            }
          };
        },
      );
      if (result.outcome === "retry") throw new Error("Realtime initializing");
      if (result.outcome !== "passed")
        throw new Error("Realtime authorization mismatch");
      console.log(`Realtime ${scenario.name} passed`);
    } finally {
      clearTimeout(timer);
      socket.onclose = null;
      socket.onerror = null;
      socket.close();
    }
  }
} catch (error) {
  const known = [
    "Realtime initializing",
    "Realtime deadline exceeded",
    "Realtime connection failed",
    "Realtime closed before reply",
    "Invalid realtime reply",
    "Realtime authorization mismatch",
  ];
  if (error instanceof Error && known.includes(error.message))
    console.error(error.message);
  console.error(
    "Realtime proof failed; no credentials or service messages emitted",
  );
  process.exitCode =
    error instanceof Error && error.message === "Realtime initializing" ? 2 : 1;
}
