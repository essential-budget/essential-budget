import assert from "node:assert/strict";
import { createServer, get } from "node:http";
import net from "node:net";

await assert.rejects(
  fetch("https://example.invalid"),
  /External network is disabled/,
);
assert.throws(
  () => get("http://example.invalid"),
  /External network is disabled/,
);
for (const port of [80, "80"])
  assert.throws(
    () => net.connect(port, "example.invalid"),
    /External network is disabled/,
  );
const server = createServer((request, response) => {
  if (request.url === "/redirect") {
    response.writeHead(302, { location: "https://example.invalid" });
    response.end();
  } else response.end("local-fixture");
});
try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert(address && typeof address === "object");
  assert.equal(
    await (await fetch(`http://127.0.0.1:${address.port}`)).text(),
    "local-fixture",
  );
  await assert.rejects(
    fetch(`http://127.0.0.1:${address.port}/redirect`),
    (error) => {
      assert.match(String(error.cause), /External network is disabled/);
      return true;
    },
  );
  console.log("External fetch/socket refusal and real loopback request pass");
} finally {
  await new Promise((resolve) => server.close(resolve));
}
