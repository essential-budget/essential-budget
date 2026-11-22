// Exercise the built entrypoint with a real loopback server on an ephemeral port.
const runtime = globalThis.Deno;
const serve = runtime.serve.bind(runtime);
Object.defineProperty(runtime, "serve", {
  value(handler) {
    return serve(
      {
        hostname: "127.0.0.1",
        port: 0,
        onListen({ port }) {
          console.log(JSON.stringify({ runtimePort: port }));
        },
      },
      handler,
    );
  },
});
await import(runtime.args[0]);
