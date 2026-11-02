import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { serveArchiveDelivery } from "../src/archive-delivery-source.js";
import { createArchiveDeliveryStream } from "../src/archive-delivery-stream.js";
import type { PortableZipSource } from "../src/portable-zip-read.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
afterEach(() => vi.useRealTimers());
function fixture(read?: PortableZipSource["read"]) {
  const bytes = Uint8Array.from({ length: 131075 }, (_, n) => n % 251);
  const offer = { id, bytes: bytes.length },
    channel = new MessageChannel();
  const sourceOwner = new AbortController(),
    streamOwner = new AbortController();
  const ranges: { offset: number; length: number }[] = [];
  const source = serveArchiveDelivery({
    offer,
    port: channel.port1,
    signal: sourceOwner.signal,
    source: {
      byteLength: bytes.length,
      async read(range, signal) {
        ranges.push({ ...range });
        expect(Object.isFrozen(range)).toBe(true);
        return read
          ? read(range, signal)
          : bytes.subarray(range.offset, range.offset + range.length);
      },
    },
  });
  void source.catch(() => {});
  const target = createArchiveDeliveryStream({
    offer,
    port: channel.port2,
    signal: streamOwner.signal,
  });
  return {
    bytes,
    offer,
    channel,
    sourceOwner,
    streamOwner,
    source,
    target,
    ranges,
    close() {
      sourceOwner.abort();
      streamOwner.abort();
      channel.port1.close();
      channel.port2.close();
    },
  };
}
describe("bounded archive delivery over real message channels", () => {
  it("transfers exact private chunks and observes complete consumption at both ends", async () => {
    const h = fixture();
    try {
      const reader = h.target.stream.getReader(),
        chunks: Uint8Array[] = [];
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        chunks.push(item.value);
      }
      expect(chunks.map((part) => part.length)).toEqual([65536, 65536, 3]);
      expect(Buffer.concat(chunks)).toEqual(Buffer.from(h.bytes));
      expect(h.bytes.buffer.byteLength).toBe(131075);
      expect(h.ranges).toEqual([
        { offset: 0, length: 65536 },
        { offset: 65536, length: 65536 },
        { offset: 131072, length: 3 },
      ]);
      expect(await h.source).toBe("delivered");
      expect(await h.target.finished).toBe("delivered");
    } finally {
      h.close();
    }
  });
  it("keeps only one queued chunk without consumer demand and forwards reader cancellation", async () => {
    const h = fixture();
    try {
      await vi.waitFor(() => expect(h.ranges).toHaveLength(1));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(h.ranges).toHaveLength(1);
      const reader = h.target.stream.getReader();
      await reader.read();
      await vi.waitFor(() => expect(h.ranges).toHaveLength(2));
      await reader.cancel();
      expect(await h.target.finished).toBe("cancelled");
      expect(await h.source).toBe("cancelled");
      expect(h.ranges).toHaveLength(2);
    } finally {
      h.close();
    }
  });
  it("cancels a pending native read and ignores its late bytes", async () => {
    let started!: () => void, release!: (value: unknown) => void;
    let readSignal: AbortSignal | undefined;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const h = fixture(async (_range, signal) => {
      readSignal = signal;
      started();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    try {
      const reader = h.target.stream.getReader();
      const rejected = expect(reader.read()).rejects.toEqual(
        platformError("cancelled"),
      );
      await ready;
      h.streamOwner.abort();
      await rejected;
      expect(await h.source).toBe("cancelled");
      expect(readSignal?.aborted).toBe(true);
      release(new Uint8Array(65536));
      await Promise.resolve();
      expect(await h.target.finished).toBe("failed");
    } finally {
      h.close();
    }
  });
  it("preserves source storage failures and sanitizes unknown read errors", async () => {
    for (const [error, code] of [
      [platformError("recovery_storage"), "recovery_storage"],
      [new RangeError("private details"), "recovery_memory"],
      [new Error("private details"), "recovery_invalid"],
    ] as const) {
      const h = fixture(async () => {
        throw error;
      });
      try {
        await expect(h.target.stream.getReader().read()).rejects.toEqual(
          platformError(code),
        );
        await expect(h.source).rejects.toEqual(platformError(code));
        expect(await h.target.finished).toBe("failed");
      } finally {
        h.close();
      }
    }
  });
  it("refuses malformed source read lengths before transfer", async () => {
    for (const value of [
      null,
      new Uint8Array(2),
      new Uint8Array(new SharedArrayBuffer(65536)),
    ]) {
      const h = fixture(async () => value);
      try {
        await expect(h.target.stream.getReader().read()).rejects.toMatchObject({
          code: "recovery_invalid",
        });
        await expect(h.source).rejects.toMatchObject({
          code: "recovery_invalid",
        });
      } finally {
        h.close();
      }
    }
  });
  it("refuses forged requests, repeated reads and premature completion", async () => {
    for (const request of [
      { id: other, operation: "read", offset: 0 },
      { id, operation: "read", offset: 1 },
      { id, operation: "read", offset: 0, length: 1 },
      { id, operation: "complete" },
    ]) {
      const channel = new MessageChannel(),
        owner = new AbortController();
      const pending = serveArchiveDelivery({
        offer: { id, bytes: 3 },
        port: channel.port1,
        signal: owner.signal,
        source: {
          byteLength: 3,
          async read() {
            return new Uint8Array(3);
          },
        },
      });
      const rejected = expect(pending).rejects.toEqual(
        platformError("recovery_invalid"),
      );
      channel.port2.postMessage(request);
      try {
        await rejected;
      } finally {
        owner.abort();
        channel.port2.close();
      }
    }
    const channel = new MessageChannel(),
      owner = new AbortController();
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const pending = serveArchiveDelivery({
      offer: { id, bytes: 3 },
      port: channel.port1,
      signal: owner.signal,
      source: {
        byteLength: 3,
        async read() {
          started();
          return new Promise(() => {});
        },
      },
    });
    const rejected = expect(pending).rejects.toEqual(
      platformError("recovery_invalid"),
    );
    channel.port2.postMessage({ id, operation: "read", offset: 0 });
    await ready;
    channel.port2.postMessage({ id, operation: "read", offset: 0 });
    try {
      await rejected;
    } finally {
      owner.abort();
      channel.port2.close();
    }
  });
  it("refuses miscorrelated or malformed replies from a transferred peer", async () => {
    for (const response of [
      { id: other, state: "chunk", offset: 0, bytes: new Uint8Array(3) },
      { id, state: "chunk", offset: 1, bytes: new Uint8Array(3) },
      { id, state: "chunk", offset: 0, bytes: new Uint8Array(2) },
      {
        id,
        state: "failed",
        error: { code: "recovery_failed", private: "details" },
      },
    ]) {
      const channel = new MessageChannel(),
        owner = new AbortController();
      channel.port1.addEventListener("message", () =>
        channel.port1.postMessage(response),
      );
      channel.port1.start();
      const target = createArchiveDeliveryStream({
        offer: { id, bytes: 3 },
        port: channel.port2,
        signal: owner.signal,
      });
      try {
        await expect(target.stream.getReader().read()).rejects.toEqual(
          platformError("recovery_invalid"),
        );
        expect(await target.finished).toBe("failed");
      } finally {
        owner.abort();
        channel.port1.close();
        channel.port2.close();
      }
    }
  });
  it("bounds a silent consumer peer and a stalled source read independently", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const channel = new MessageChannel(),
      owner = new AbortController();
    const target = createArchiveDeliveryStream({
      offer: { id, bytes: 3 },
      port: channel.port2,
      signal: owner.signal,
    });
    const rejected = expect(target.stream.getReader().read()).rejects.toEqual(
      platformError("retry_later"),
    );
    try {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(10001);
      await rejected;
      expect(await target.finished).toBe("failed");
    } finally {
      owner.abort();
      channel.port1.close();
      channel.port2.close();
    }
    const sourceChannel = new MessageChannel(),
      sourceOwner = new AbortController();
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const pending = serveArchiveDelivery({
      offer: { id, bytes: 3 },
      port: sourceChannel.port1,
      signal: sourceOwner.signal,
      source: {
        byteLength: 3,
        async read() {
          started();
          return new Promise(() => {});
        },
      },
    });
    const failed = expect(pending).rejects.toEqual(
      platformError("retry_later"),
    );
    sourceChannel.port2.postMessage({ id, operation: "read", offset: 0 });
    try {
      await ready;
      await vi.advanceTimersByTimeAsync(10001);
      await failed;
    } finally {
      sourceOwner.abort();
      sourceChannel.port1.close();
      sourceChannel.port2.close();
    }
  });
  it("refuses invalid offers, mismatched source sizes and already-cancelled owners", async () => {
    for (const offer of [
      { id, bytes: 0 },
      { id, bytes: 4 },
    ]) {
      const channel = new MessageChannel();
      await expect(
        serveArchiveDelivery({
          offer,
          source: {
            byteLength: 3,
            async read() {
              return new Uint8Array(3);
            },
          },
          port: channel.port1,
          signal: new AbortController().signal,
        }),
      ).rejects.toEqual(platformError("invalid_input"));
      channel.port2.close();
    }
    const invalid = new MessageChannel();
    expect(() =>
      createArchiveDeliveryStream({
        offer: { id, bytes: 0 },
        port: invalid.port1,
        signal: new AbortController().signal,
      }),
    ).toThrow();
    invalid.port2.close();
    const h = fixture();
    try {
      const failed = expect(h.source).rejects.toEqual(
        platformError("cancelled"),
      );
      h.sourceOwner.abort();
      await failed;
      await expect(h.target.stream.getReader().read()).rejects.toMatchObject({
        code: "cancelled",
      });
    } finally {
      h.close();
    }
    const channel = new MessageChannel(),
      owner = new AbortController();
    owner.abort();
    const target = createArchiveDeliveryStream({
      offer: { id, bytes: 3 },
      port: channel.port1,
      signal: owner.signal,
    });
    try {
      await expect(target.stream.getReader().read()).rejects.toEqual(
        platformError("cancelled"),
      );
    } finally {
      channel.port2.close();
    }
  });
});
