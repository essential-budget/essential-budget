import { once } from "node:events";
import { createServer as httpServer, request as httpRequest } from "node:http";
import { createServer as httpsServer } from "node:https";
import { connect } from "node:net";
import type { Duplex } from "node:stream";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

/** A loopback-only HTTPS gateway for the one synthetic project. Native WebKit
 * service-worker passthrough cannot depend on page routing. No request is ever
 * forwarded to a real project; the disposable certificate is test-only. */
export async function createPwaGateway(appOrigin: string) {
  const hostname = "a".repeat(20) + ".supabase.co";
  const directory = await mkdtemp(join(tmpdir(), "eb-pwa-gateway-"));
  const sockets = new Set<Duplex>();
  const failures: string[] = [];
  let abortedUploads = 0;
  let handler: (request: Request) => Promise<Response> = async () =>
    new Response(null, { status: 503 });
  const certificate = join(directory, "certificate.pem"),
    key = join(directory, "key.pem");
  let server: ReturnType<typeof httpsServer> | undefined;
  let proxy: ReturnType<typeof httpServer> | undefined;
  async function close() {
    for (const socket of sockets) socket.destroy();
    try {
      const outcomes = await Promise.allSettled(
        [proxy, server].map(async (listener) => {
          if (listener?.listening)
            await new Promise<void>((resolve, reject) =>
              listener.close((error) => (error ? reject(error) : resolve())),
            );
        }),
      );
      if (outcomes.some((outcome) => outcome.status === "rejected"))
        throw new Error("Synthetic gateway listener cleanup failed");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=" + hostname,
        "-keyout",
        key,
        "-out",
        certificate,
      ],
      { stdio: "ignore" },
    );
    server = httpsServer(
      { key: await readFile(key), cert: await readFile(certificate) },
      (incoming, outgoing) => {
        void (async () => {
          const headers = {
            "Access-Control-Allow-Origin": appOrigin,
            "Access-Control-Allow-Headers":
              "authorization,apikey,content-type,accept,x-client-info,x-supabase-api-version,x-eb-restore-stage,x-eb-source-object",
            "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
            "Cache-Control": "no-store",
          };
          if (incoming.headers.host !== hostname)
            throw new Error("Foreign synthetic TLS host");
          if (incoming.method === "OPTIONS") {
            outgoing.writeHead(204, headers);
            outgoing.end();
            return;
          }
          let body = Buffer.alloc(0);
          try {
            for await (const part of incoming) {
              body = Buffer.concat([body, Buffer.from(part)]);
              if (body.length > 1048576)
                throw new Error("Synthetic gateway body exceeds fixture bound");
            }
          } catch (error) {
            // Reload can cancel an upload before dispatch. Handler failures are
            // outside this catch and remain failures even after disconnection.
            if (
              incoming.aborted &&
              !incoming.complete &&
              error instanceof Error &&
              "code" in error &&
              error.code === "ECONNRESET"
            ) {
              abortedUploads++;
              return;
            }
            throw error;
          }
          const requestHeaders = new Headers();
          for (const [name, value] of Object.entries(incoming.headers))
            if (typeof value === "string") requestHeaders.set(name, value);
          const request = new Request("https://" + hostname + incoming.url, {
            method: incoming.method ?? "GET",
            headers: requestHeaders,
            ...(body.length ? { body: new Uint8Array(body).buffer } : {}),
          });
          const response = await handler(request);
          const outgoingHeaders = new Headers(headers);
          for (const [name, value] of response.headers)
            outgoingHeaders.set(name, value);
          outgoing.writeHead(
            response.status,
            Object.fromEntries(outgoingHeaders),
          );
          outgoing.end(Buffer.from(await response.arrayBuffer()));
        })().catch((error: unknown) => {
          failures.push(
            error instanceof Error ? error.message : "Synthetic gateway failed",
          );
          outgoing.writeHead(500);
          outgoing.end();
        });
      },
    );
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const tlsAddress = server.address();
    if (!tlsAddress || typeof tlsAddress === "string")
      throw new Error("Missing synthetic TLS listener");
    proxy = httpServer((incoming, outgoing) => {
      let address: URL;
      try {
        address = new URL(incoming.url ?? "");
      } catch {
        outgoing.writeHead(400);
        outgoing.end();
        return;
      }
      if (address.origin !== appOrigin) {
        failures.push("Foreign HTTP proxy destination");
        outgoing.writeHead(403);
        outgoing.end();
        return;
      }
      const upstream = httpRequest(
        address,
        { method: incoming.method, headers: incoming.headers },
        (response) => {
          outgoing.writeHead(response.statusCode ?? 502, response.headers);
          response.pipe(outgoing);
        },
      );
      upstream.on("error", () => {
        outgoing.writeHead(502);
        outgoing.end();
      });
      incoming.pipe(upstream);
    });
    proxy.on("connection", (socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    });
    proxy.on("connect", (incoming, client, head) => {
      if (incoming.url !== hostname + ":443") {
        failures.push("Foreign HTTPS proxy destination");
        client.destroy();
        return;
      }
      const upstream = connect(tlsAddress.port, "127.0.0.1");
      sockets.add(upstream);
      upstream.once("close", () => sockets.delete(upstream));
      upstream.once("connect", () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) upstream.write(head);
        client.pipe(upstream);
        upstream.pipe(client);
      });
      upstream.on("error", () => client.destroy());
      client.on("error", () => upstream.destroy());
      client.once("close", () => upstream.destroy());
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    const address = proxy.address();
    if (!address || typeof address === "string")
      throw new Error("Missing synthetic proxy listener");
    return {
      url: "http://127.0.0.1:" + address.port,
      failures,
      get abortedUploads() {
        return abortedUploads;
      },
      handle(next: typeof handler) {
        handler = next;
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
export type PwaGateway = Awaited<ReturnType<typeof createPwaGateway>>;
