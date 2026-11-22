import {
  createServer as createTlsServer,
  createSecureContext,
  TLSSocket,
} from "node:tls";
import { createServer as createTcpServer, type Socket } from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

export async function syntheticSmtpServer(
  options: {
    starttls?: boolean;
    outcome?:
      | "accepted"
      | "auth-rejected"
      | "recipient-rejected"
      | "data-rejected"
      | "disconnect"
      | "stall"
      | "no-tls";
  } = {},
) {
  const directory = await mkdtemp(join(tmpdir(), "eb-email-"));
  const sockets = new Set<Socket>();
  const commands: string[] = [],
    messages: string[] = [];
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
        "-keyout",
        join(directory, "key.pem"),
        "-out",
        join(directory, "cert.pem"),
        "-subj",
        "/CN=smtp.example.test",
        "-addext",
        "subjectAltName=DNS:smtp.example.test",
      ],
      { stdio: "ignore" },
    );
    const key = await readFile(join(directory, "key.pem")),
      cert = await readFile(join(directory, "cert.pem"));
    const context = createSecureContext({ key, cert });
    function attach(socket: Socket, encrypted: boolean, greet: boolean) {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => sockets.delete(socket));
      let buffer = "",
        data = false,
        message = "";
      const receive = (chunk: Buffer) => {
        buffer += chunk.toString();
        for (;;) {
          const index = buffer.indexOf("\r\n");
          if (index < 0) return;
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          if (data) {
            if (line !== ".") {
              message += line + "\r\n";
              continue;
            }
            data = false;
            messages.push(message);
            message = "";
            if (options.outcome === "disconnect") {
              socket.destroy();
              return;
            }
            if (options.outcome === "stall") return;
            socket.write(
              options.outcome === "data-rejected"
                ? "550 message rejected\r\n"
                : "250 queued\r\n",
            );
            continue;
          }
          commands.push(line);
          if (line.startsWith("EHLO"))
            socket.write(
              "250-smtp.example.test\r\n" +
                (!encrypted && options.outcome !== "no-tls"
                  ? "250-STARTTLS\r\n"
                  : "") +
                "250 AUTH PLAIN\r\n",
            );
          else if (line === "STARTTLS") {
            if (options.outcome === "no-tls") {
              socket.write("454 TLS unavailable\r\n");
              continue;
            }
            socket.removeListener("data", receive);
            socket.write("220 ready for TLS\r\n");
            const secured = new TLSSocket(socket, {
              isServer: true,
              secureContext: context,
            });
            attach(secured, true, false);
            return;
          } else if (line.startsWith("AUTH"))
            socket.write(
              options.outcome === "auth-rejected"
                ? "535 authentication rejected\r\n"
                : "235 authenticated\r\n",
            );
          else if (line.startsWith("MAIL FROM"))
            socket.write("250 sender accepted\r\n");
          else if (line.startsWith("RCPT TO"))
            socket.write(
              options.outcome === "recipient-rejected"
                ? "550 recipient rejected\r\n"
                : "250 recipient accepted\r\n",
            );
          else if (line === "DATA") {
            data = true;
            socket.write("354 send message\r\n");
          } else if (line === "QUIT") {
            socket.end("221 goodbye\r\n");
          } else socket.write("250 okay\r\n");
        }
      };
      socket.on("data", receive);
      if (greet) socket.write("220 smtp.example.test synthetic server\r\n");
    }
    const server = options.starttls
      ? createTcpServer((socket) => attach(socket, false, true))
      : createTlsServer({ key, cert }, (socket) => attach(socket, true, true));
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Synthetic SMTP address unavailable");
    return {
      port: address.port,
      cert,
      commands,
      messages,
      sockets,
      async close() {
        for (const socket of sockets) socket.destroy();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await rm(directory, { recursive: true, force: true });
      },
    };
  } catch (error) {
    for (const socket of sockets) socket.destroy();
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
