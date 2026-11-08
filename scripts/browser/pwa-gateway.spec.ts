import { test, expect } from "@playwright/test";
import { once } from "node:events";
import { request } from "node:http";
import { connect } from "node:tls";
import { createPwaGateway } from "./pwa-gateway-fixture.js";

const hostname = "a".repeat(20) + ".supabase.co";
async function tunnel(url: string) {
  const proxy = new URL(url);
  const connecting = request({
    hostname: proxy.hostname,
    port: proxy.port,
    method: "CONNECT",
    path: hostname + ":443",
  });
  const ready = once(connecting, "connect");
  connecting.end();
  const [, socket] = await ready;
  const tls = connect({
    socket,
    servername: hostname,
    rejectUnauthorized: false,
  });
  await once(tls, "secureConnect");
  return tls;
}

test("an incomplete client upload is canceled before dispatch while handler failures remain visible", async () => {
  const gateway = await createPwaGateway("http://127.0.0.1:12345");
  let calls = 0;
  gateway.handle(async () => {
    calls++;
    return new Response("confirmed");
  });
  try {
    const interrupted = await tunnel(gateway.url);
    const continuing = once(interrupted, "data");
    interrupted.write(
      `POST /rest/v1/rpc/synthetic HTTP/1.1\r\nHost: ${hostname}\r\nContent-Length: 100\r\nExpect: 100-continue\r\n\r\n`,
    );
    const [continueBytes] = await continuing;
    expect(String(continueBytes)).toContain("100 Continue");
    interrupted.destroy();
    await expect.poll(() => gateway.abortedUploads).toBe(1);
    expect(calls).toBe(0);
    expect(gateway.failures).toEqual([]);

    const complete = await tunnel(gateway.url);
    const completed = once(complete, "data");
    complete.write(
      `POST /rest/v1/rpc/synthetic HTTP/1.1\r\nHost: ${hostname}\r\nContent-Length: 2\r\n\r\n{}`,
    );
    const [completeBytes] = await completed;
    expect(String(completeBytes)).toContain("200 OK");
    expect(calls).toBe(1);
    complete.destroy();

    gateway.handle(async () => {
      throw Object.assign(new Error("aborted"), { code: "ECONNRESET" });
    });
    const failing = await tunnel(gateway.url);
    const failed = once(failing, "data");
    failing.write(
      `POST /rest/v1/rpc/synthetic HTTP/1.1\r\nHost: ${hostname}\r\nContent-Length: 2\r\n\r\n{}`,
    );
    const [failureBytes] = await failed;
    expect(String(failureBytes)).toContain("500 Internal Server Error");
    expect(gateway.failures).toEqual(["aborted"]);
    expect(gateway.abortedUploads).toBe(1);
    failing.destroy();
  } finally {
    await gateway.close();
  }
});
