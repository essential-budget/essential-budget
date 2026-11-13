import { afterEach, describe, expect, it, vi } from "vitest";
import {
  archiveDeliveryUrl,
  requireArchiveDeliveryRegistration,
} from "@essential-budget/core/archive-delivery";
import { createArchiveDeliveryService } from "../src/archive-delivery-service.js";
import { serveArchiveDelivery } from "../src/archive-delivery-source.js";
const scope = "https://example.test/app/";
const id = (n: number) =>
  `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const client = (n = 1) => ({
  id: "client-" + n,
  url: scope + "home",
  type: "window",
});
afterEach(() => vi.useRealTimers());
function setup(
  lookup: (id: string) => Promise<unknown> = async (value) =>
    client(Number(value.slice(7))),
) {
  const owner = new AbortController();
  const configuration = { scope, client: lookup, signal: owner.signal };
  const service = createArchiveDeliveryService(configuration);
  const cleanups: (() => void)[] = [];
  function offer(
    n = 1,
    actor: unknown = client(n),
    input?: unknown,
    kind?: "backup" | "report",
  ) {
    const value = {
        id: id(n),
        bytes: 65539,
        ...(kind === undefined ? {} : { kind }),
      },
      data = new Uint8Array(value.bytes).fill(n);
    const producer = new MessageChannel(),
      ack = new MessageChannel(),
      sourceOwner = new AbortController();
    const source = serveArchiveDelivery({
      offer: value,
      source: {
        byteLength: data.length,
        async read(range) {
          return data.subarray(range.offset, range.offset + range.length);
        },
      },
      port: producer.port1,
      signal: sourceOwner.signal,
    });
    void source.catch(() => {});
    const acknowledged = new Promise<
      ReturnType<typeof requireArchiveDeliveryRegistration>
    >((resolve, reject) => {
      ack.port1.addEventListener(
        "message",
        (event) => {
          try {
            resolve(
              requireArchiveDeliveryRegistration(
                "data" in event ? event.data : undefined,
                value,
                scope,
              ),
            );
          } catch (error) {
            reject(error);
          }
        },
        { once: true },
      );
      ack.port1.start();
    });
    const registration = service.register(
      input ?? { ...value, operation: "archive-download" },
      actor,
      [producer.port2, ack.port2],
    );
    cleanups.push(() => {
      sourceOwner.abort();
      producer.port1.close();
      producer.port2.close();
      ack.port1.close();
      ack.port2.close();
    });
    return {
      value,
      cancel: () => sourceOwner.abort(),
      data,
      source,
      acknowledged,
      registration,
      url: archiveDeliveryUrl(scope, value.id),
    };
  }
  return {
    owner,
    configuration,
    service,
    offer,
    close() {
      service.dispose();
      owner.abort();
      for (const close of cleanups) close();
    },
  };
}
describe("one-use service-worker archive delivery", () => {
  it("retires an idle cancelled producer and admits a fresh offer from the same window", async () => {
    const h = setup();
    try {
      const first = h.offer();
      await first.acknowledged;
      first.cancel();
      await expect(first.source).rejects.toMatchObject({ code: "cancelled" });
      await first.registration;
      expect(
        h.service.respond(new Request(first.url), "client-1")?.response.status,
      ).toBe(404);
      const second = h.offer(2, client());
      expect(await second.acknowledged).toMatchObject({ state: "registered" });
      const response = h.service.respond(new Request(second.url), "client-1")!;
      expect(new Uint8Array(await response.response.arrayBuffer())).toEqual(
        second.data,
      );
      await response.finished;
      await second.registration;
      expect(await second.source).toBe("delivered");
    } finally {
      h.close();
    }
  });

  it.each([undefined, "backup", "report"] as const)(
    "binds a live window and consumes a %s offer with exact noncacheable bytes once",
    async (kind) => {
      const h = setup();
      try {
        const offer = h.offer(1, client(), undefined, kind);
        expect(await offer.acknowledged).toEqual({
          id: offer.value.id,
          state: "registered",
          url: offer.url,
        });
        expect(
          h.service.respond(new Request(offer.url), "other-client")?.response
            .status,
        ).toBe(403);
        expect(
          h.service.respond(
            new Request(offer.url, { method: "POST" }),
            "client-1",
          )?.response.status,
        ).toBe(405);
        expect(
          h.service.respond(
            new Request(offer.url, { headers: { range: "bytes=1-" } }),
            "client-1",
          )?.response.status,
        ).toBe(416);
        const response = h.service.respond(new Request(offer.url), "client-1")!;
        expect(response.response.status).toBe(200);
        expect(response.response.headers.get("content-type")).toBe(
          "application/zip",
        );
        expect(response.response.headers.get("content-disposition")).toBe(
          kind === "report"
            ? 'attachment; filename="essential-budget-report.zip"'
            : 'attachment; filename="essential-budget-backup.zip"',
        );
        expect(response.response.headers.get("content-length")).toBe(
          String(offer.data.length),
        );
        expect(response.response.headers.get("cache-control")).toBe("no-store");
        expect(
          h.service.respond(new Request(offer.url), "client-1")?.response
            .status,
        ).toBe(410);
        expect(new Uint8Array(await response.response.arrayBuffer())).toEqual(
          offer.data,
        );
        await response.finished;
        await offer.registration;
        expect(await offer.source).toBe("delivered");
        expect(
          h.service.respond(new Request(offer.url), "client-1")?.response
            .status,
        ).toBe(404);
      } finally {
        h.close();
      }
    },
  );
  it("captures the report profile before waiting for the live window lookup", async () => {
    let release!: (value: unknown) => void;
    let lookupStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      lookupStarted = resolve;
    });
    const h = setup(
      () =>
        new Promise((resolve) => {
          release = resolve;
          lookupStarted();
        }),
    );
    const registration = {
      id: id(1),
      bytes: 65539,
      kind: "report",
      operation: "archive-download",
    };
    try {
      const offer = h.offer(1, client(), registration, "report");
      await started;
      registration.kind = "backup";
      registration.bytes = 1;
      release(client());
      expect(await offer.acknowledged).toMatchObject({ state: "registered" });
      const response = h.service.respond(new Request(offer.url), "client-1")!;
      expect(response.response.headers.get("content-disposition")).toBe(
        'attachment; filename="essential-budget-report.zip"',
      );
      expect(new Uint8Array(await response.response.arrayBuffer())).toEqual(
        offer.data,
      );
      await response.finished;
      await offer.registration;
      expect(await offer.source).toBe("delivered");
    } finally {
      h.close();
    }
  });
  it("supports attachment navigation without clientId only through the registered opaque capability", async () => {
    const h = setup();
    try {
      const offer = h.offer();
      await offer.acknowledged;
      expect(
        h.service.respond(new Request(scope + "__eb_archive__/foreign"), "")
          ?.response.status,
      ).toBe(404);
      expect(
        h.service.respond(new Request(offer.url + "?token=x"), "")?.response
          .status,
      ).toBe(404);
      expect(h.service.respond(new Request(scope + "home"), "")).toBeNull();
      expect(
        h.service.respond(
          new Request(offer.url.replace("example.test", "foreign.test")),
          "",
        ),
      ).toBeNull();
      const response = h.service.respond(new Request(offer.url), "")!;
      expect(new Uint8Array(await response.response.arrayBuffer())).toEqual(
        offer.data,
      );
      await response.finished;
      await offer.registration;
      expect(await offer.source).toBe("delivered");
    } finally {
      h.close();
    }
  });
  it("refuses foreign or changed windows and malformed registration metadata", async () => {
    for (const [actor, lookup, expected] of [
      [
        { ...client(), url: "https://foreign.test/" },
        async () => client(),
        "invalid_input",
      ],
      [{ ...client(), type: "worker" }, async () => client(), "invalid_input"],
      [client(), async () => null, "denied"],
      [client(), async () => client(2), "denied"],
      [
        client(),
        async () => ({ ...client(), url: scope + "changed" }),
        "denied",
      ],
    ] as const) {
      const h = setup(lookup);
      try {
        const offer = h.offer(1, actor);
        expect(await offer.acknowledged).toMatchObject({
          state: "failed",
          error: { code: expected },
        });
        await offer.registration;
        expect(await offer.source).toBe("cancelled");
      } finally {
        h.close();
      }
    }
    const h = setup();
    try {
      const channel = new MessageChannel();
      await h.service.register(
        {
          id: id(1),
          bytes: 3,
          operation: "archive-download",
          private: "forbidden",
        },
        client(),
        [channel.port1],
      );
      channel.port2.close();
      expect(
        h.service.respond(
          new Request(archiveDeliveryUrl(scope, id(1))),
          "client-1",
        )?.response.status,
      ).toBe(404);
    } finally {
      h.close();
    }
  });
  it("refuses duplicate capabilities and a second active offer from the same window", async () => {
    const h = setup();
    try {
      const first = h.offer();
      await first.acknowledged;
      const duplicate = h.offer(1, client(2));
      expect(await duplicate.acknowledged).toMatchObject({
        state: "failed",
        error: { code: "retry_later" },
      });
      const sameWindow = h.offer(2, client());
      expect(await sameWindow.acknowledged).toMatchObject({
        state: "failed",
        error: { code: "retry_later" },
      });
      h.service.dispose();
      await Promise.all([
        first.registration,
        duplicate.registration,
        sameWindow.registration,
      ]);
      expect(await first.source).toBe("cancelled");
    } finally {
      h.close();
    }
  });
  it("bounds pending client lookups with accepted offers and disposes all pending work", async () => {
    let calls = 0;
    const h = setup(async () => {
      calls++;
      return new Promise(() => {});
    });
    try {
      const pending = [h.offer(1), h.offer(2), h.offer(3), h.offer(4)];
      const refused = h.offer(5);
      expect(await refused.acknowledged).toMatchObject({
        state: "failed",
        error: { code: "retry_later" },
      });
      expect(calls).toBe(4);
      h.service.dispose();
      for (const offer of pending) {
        expect(await offer.acknowledged).toMatchObject({
          state: "failed",
          error: { code: "cancelled" },
        });
        await offer.registration;
        expect(await offer.source).toBe("cancelled");
      }
      const after = h.offer(6);
      expect(await after.acknowledged).toMatchObject({
        state: "failed",
        error: { code: "cancelled" },
      });
      expect(calls).toBe(4);
      expect(
        h.service.respond(new Request(after.url), "")?.response.status,
      ).toBe(503);
    } finally {
      h.close();
    }
  });
  it("bounds client lookup time without classifying it as a user cancellation", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = setup(async () => new Promise(() => {}));
    try {
      const offer = h.offer();
      await vi.advanceTimersByTimeAsync(10001);
      expect(await offer.acknowledged).toMatchObject({
        state: "failed",
        error: { code: "retry_later" },
      });
      await offer.registration;
      expect(await offer.source).toBe("cancelled");
    } finally {
      h.close();
    }
  });
  it("expires unused offers and releases their producer and admission slot", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = setup();
    try {
      const offer = h.offer();
      await offer.acknowledged;
      await vi.advanceTimersByTimeAsync(60001);
      await offer.registration;
      expect(await offer.source).toBe("cancelled");
      expect(
        h.service.respond(new Request(offer.url), "")?.response.status,
      ).toBe(404);
      const next = h.offer(2, client());
      expect(await next.acknowledged).toMatchObject({ state: "registered" });
    } finally {
      h.close();
    }
  });
  it.each(["backup", "report"] as const)(
    "forwards response and lifetime cancellation for %s",
    async (kind) => {
      for (const direct of [true, false]) {
        const h = setup();
        try {
          const offer = h.offer(1, client(), undefined, kind);
          await offer.acknowledged;
          const response = h.service.respond(
            new Request(offer.url),
            "client-1",
          )!;
          const reader = response.response.body!.getReader();
          await reader.read();
          if (direct) await reader.cancel();
          else {
            h.owner.abort();
            await expect(reader.read()).rejects.toMatchObject({
              code: "cancelled",
            });
          }
          await response.finished;
          await offer.registration;
          expect(await offer.source).toBe("cancelled");
        } finally {
          h.close();
        }
      }
    },
  );
  it("captures the original scope, lookup function and lifetime before callers mutate their configuration", async () => {
    const h = setup();
    try {
      h.configuration.scope = "https://foreign.test/";
      h.configuration.client = async () => null;
      h.configuration.signal = new AbortController().signal;
      const offer = h.offer();
      expect(await offer.acknowledged).toMatchObject({
        state: "registered",
        url: offer.url,
      });
      h.owner.abort();
      await offer.registration;
      expect(await offer.source).toBe("cancelled");
      expect(
        h.service.respond(new Request(offer.url), "")?.response.status,
      ).toBe(503);
    } finally {
      h.close();
    }
  });
});
