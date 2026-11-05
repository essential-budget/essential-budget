import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createBrowserPortableRecoveryWorker,
  type PortableRecoveryWorkerPort,
  type PortableRecoveryConsumer,
} from "../src/browser-portable-recovery-worker.js";
import { platformError } from "@essential-budget/core/errors";
import { portableManifestSchema } from "@essential-budget/core/portable-manifest";
import {
  recoveryWorkerReplySchema,
  type RecoveryWorkerStart,
} from "@essential-budget/core/portable-recovery-worker";
import type { ArchiveDeliveryPort } from "../src/archive-delivery-ports.js";
import {
  setup as stageSetup,
  id,
  manifest,
  deferred,
} from "./restore-stage-fixture.js";

const cleanup: Array<() => void> = [];
const imageManifest = portableManifestSchema.parse({
  ...manifest,
  imageCount: 1,
  partCount: 4,
  contents: { ...manifest.contents, "file-object": 1 },
});
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
  vi.useRealTimers();
});
function setup(acknowledgeCancel = true) {
  const stage = stageSetup(),
    lifetime = new AbortController();
  const held = {
    stageId: id(2),
    signal: lifetime.signal,
    assertActive() {
      stage.scope.captureSession(stage.context);
      if (lifetime.signal.aborted) throw platformError("cancelled");
    },
  };
  const consumer = {
    manifest: vi.fn<PortableRecoveryConsumer["manifest"]>(async () => held),
    append: vi.fn<PortableRecoveryConsumer["append"]>(async () => {}),
    rowsReady: vi.fn<PortableRecoveryConsumer["rowsReady"]>(async () => {}),
    image: vi.fn<PortableRecoveryConsumer["image"]>(async () => {}),
  };
  const workers: Array<{
    observer: Parameters<PortableRecoveryWorkerPort["listen"]>[0];
    command?: RecoveryWorkerStart;
    rpc?: ArchiveDeliveryPort;
    replies: unknown[];
    terminate: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  }> = [];
  let serial = 100;
  const received: Uint8Array[] = [];
  const capability = createBrowserPortableRecoveryWorker({
    scope: stage.scope,
    connection: stage.connection,
    createId: () => id(serial++),
    now: Date.now,
    createChannel() {
      const channel = new MessageChannel();
      channel.port1.addEventListener("message", (event: Event) => {
        const value: unknown = "data" in event ? event.data : undefined;
        if (
          typeof value === "object" &&
          value !== null &&
          "bytes" in value &&
          value.bytes instanceof Uint8Array
        )
          received.push(value.bytes);
      });
      return channel;
    },
    createWorker() {
      let current: (typeof workers)[number];
      const terminate = vi.fn(),
        remove = vi.fn();
      return {
        listen(observer) {
          current = { observer, replies: [], terminate, remove };
          workers.push(current);
          return remove;
        },
        terminate,
        post(command, file, ports) {
          expect(file).toBeInstanceOf(File);
          current.command = command;
          current.rpc = ports[0]!;
          cleanup.push(() => current.rpc?.close());
          current.rpc.addEventListener("message", (event: Event) => {
            const value: unknown = "data" in event ? event.data : undefined;
            if (
              typeof value === "object" &&
              value !== null &&
              "operation" in value &&
              value.operation === "cancel"
            ) {
              if (acknowledgeCancel)
                current.observer.message(
                  {
                    state: "failed",
                    jobId: command.job.id,
                    error: platformError("cancelled"),
                  },
                  [],
                );
            } else current.replies.push(recoveryWorkerReplySchema.parse(value));
          });
          current.rpc.start();
        },
      };
    },
  });
  cleanup.push(() => {
    lifetime.abort();
    stage.scope.clear();
  });
  function run(images = false) {
    return capability.run(
      stage.context,
      {
        file: new File([new Uint8Array([1])], "synthetic.zip"),
        passphrase: "synthetic maple river lantern compass",
        ...(images
          ? {
              phase: "images" as const,
              stageId: held.stageId,
              expected: imageManifest,
            }
          : { phase: "stage" as const }),
      },
      consumer,
    );
  }
  function current() {
    const worker = workers.at(-1);
    expect(worker?.command).toBeDefined();
    return worker!;
  }
  function send(
    operation: string,
    sequence: number,
    extra: Record<string, unknown> = {},
    transfer: ArrayBuffer[] = [],
  ) {
    const worker = current();
    worker.rpc!.postMessage(
      { jobId: worker.command!.job.id, sequence, operation, ...extra },
      transfer,
    );
  }
  async function replies(count: number) {
    await vi.waitFor(() => expect(current().replies).toHaveLength(count));
  }
  async function admitted() {
    const command = current().command!;
    send("manifest", 1, {
      manifest: command.phase === "images" ? command.expected : manifest,
    });
    await replies(1);
  }
  function finish(extra: Record<string, unknown> = {}) {
    const worker = current();
    const root = worker.command!.phase === "images" ? imageManifest : manifest;
    worker.observer.message(
      {
        jobId: worker.command!.job.id,
        state: "complete",
        manifest: root,
        entries: 3 + root.partCount,
        pages: 1,
        parts: root.partCount,
        images: root.imageCount,
        cleanup: "complete",
        ...extra,
      },
      [],
    );
  }
  function progress(sequence: number, phase = "rows") {
    const worker = current();
    worker.observer.message(
      { jobId: worker.command!.job.id, state: "progress", sequence, phase },
      [],
    );
  }
  return {
    ...stage,
    held,
    lifetime,
    consumer,
    workers,
    capability,
    run,
    current,
    send,
    replies,
    admitted,
    finish,
    progress,
    received,
  };
}
const append = {
  operation: "append",
  stageId: id(2),
  entity: "budget",
  offset: 0,
  payload: "eAo=",
};
function image() {
  const bytes = new Uint8Array([1, 2, 3]);
  return {
    bytes,
    part: {
      kind: "image",
      id: id(20),
      objectId: id(21),
      plaintextBytes: 3,
      plaintextSha256: "a".repeat(64),
      ciphertextBytes: 100,
      ciphertextSha256: "b".repeat(64),
      metadata: {
        mimeType: "image/png",
        byteSize: 3,
        sha256: "a".repeat(64),
        width: 1,
        height: 1,
      },
    },
  };
}
describe("scoped disposable selected-file recovery Worker", () => {
  it("acknowledges ordered effects and reuses the controller only with a fresh Worker", async () => {
    const fixture = setup();
    for (let n = 0; n < 2; n++) {
      const pending = fixture.run();
      await fixture.admitted();
      fixture.send("append", 2, { request: append });
      await fixture.replies(2);
      fixture.send("rows-ready", 3);
      await fixture.replies(3);
      fixture.finish();
      expect((await pending).cleanup).toBe("complete");
      expect(fixture.current().terminate).toHaveBeenCalledOnce();
      expect(fixture.current().remove).toHaveBeenCalledOnce();
    }
    expect(fixture.workers).toHaveLength(2);
    expect(fixture.workers[0]!.command!.job.id).not.toBe(
      fixture.workers[1]!.command!.job.id,
    );
    expect(fixture.consumer.append).toHaveBeenCalledTimes(2);
    expect(fixture.held.signal.aborted).toBe(false);
  });
  it("rejects concurrent runs, non-Files, invalid passphrases and stale sessions without extra Workers", async () => {
    const fixture = setup(),
      pending = fixture.run(),
      failed = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    await expect(fixture.run()).rejects.toMatchObject({ code: "retry_later" });
    for (const input of [
      { file: {}, passphrase: "synthetic valid recovery passphrase" },
      { file: new File(["x"], "synthetic.zip"), passphrase: "" },
    ])
      await expect(
        fixture.capability.run(
          fixture.context,
          { phase: "stage", ...input },
          fixture.consumer,
        ),
      ).rejects.toMatchObject({ code: "invalid_input" });
    fixture.scope.clear();
    await failed;
    await expect(fixture.run()).rejects.toMatchObject({ code: "cancelled" });
    expect(fixture.workers).toHaveLength(1);
  });
  it("refuses stale sequence, cross-stage writes and rows after finish", async () => {
    for (const kind of ["sequence", "stage", "finished"]) {
      const fixture = setup(),
        pending = fixture.run(),
        failed = expect(pending).rejects.toMatchObject({
          code: "recovery_invalid",
        });
      await fixture.admitted();
      if (kind === "finished") {
        fixture.send("rows-ready", 2);
        await fixture.replies(2);
      }
      fixture.send(
        "append",
        kind === "sequence" ? 1 : kind === "finished" ? 3 : 2,
        {
          request: {
            ...append,
            ...(kind === "stage" ? { stageId: id(99) } : {}),
          },
        },
      );
      await failed;
      expect(fixture.consumer.append).not.toHaveBeenCalled();
      expect(fixture.current().terminate).toHaveBeenCalledOnce();
    }
  });
  it("refuses overlapping requests and observes a stalled consumer's late settlement", async () => {
    const fixture = setup(),
      hold = deferred<void>();
    fixture.consumer.append.mockImplementation(() => hold.promise);
    const pending = fixture.run(),
      failed = expect(pending).rejects.toMatchObject({
        code: "recovery_invalid",
      });
    await fixture.admitted();
    fixture.send("append", 2, { request: append });
    await vi.waitFor(() =>
      expect(fixture.consumer.append).toHaveBeenCalledOnce(),
    );
    fixture.send("rows-ready", 3);
    await failed;
    hold.resolve();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fixture.current().replies).toHaveLength(1);
    expect(fixture.consumer.rowsReady).not.toHaveBeenCalled();
  });
  it("refuses images in the row pass and exact-root mismatches before image admission", async () => {
    const fixture = setup(),
      pending = fixture.run(),
      failed = expect(pending).rejects.toMatchObject({
        code: "recovery_invalid",
      });
    await fixture.admitted();
    fixture.send("rows-ready", 2);
    await fixture.replies(2);
    fixture.send("image", 3, image());
    await failed;
    expect(fixture.consumer.image).not.toHaveBeenCalled();
    const next = fixture.run(true),
      rejected = expect(next).rejects.toMatchObject({
        code: "recovery_invalid",
      });
    fixture.send("manifest", 1, {
      manifest: { ...manifest, generationId: id(98) },
    });
    await rejected;
    expect(fixture.consumer.manifest).toHaveBeenCalledOnce();
  });
  it("erases transferred image bytes immediately on sign-out while its consumer is stalled", async () => {
    const fixture = setup(),
      hold = deferred<void>();
    fixture.consumer.image.mockImplementation(() => hold.promise);
    const pending = fixture.run(true),
      failed = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    await fixture.admitted();
    fixture.send("rows-ready", 2);
    await fixture.replies(2);
    const request = image();
    fixture.send("image", 3, request, [request.bytes.buffer]);
    expect(request.bytes.byteLength).toBe(0);
    await vi.waitFor(() =>
      expect(fixture.consumer.image).toHaveBeenCalledOnce(),
    );
    const owned = fixture.consumer.image.mock.calls[0]![0].bytes;
    expect([...owned]).toEqual([1, 2, 3]);
    fixture.scope.clear();
    expect([...owned]).toEqual([0, 0, 0]);
    await failed;
    hold.resolve();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fixture.current().replies).toHaveLength(2);
  });
  it("requires every declared image acknowledgment and erases successful transfers", async () => {
    const missing = setup(),
      pending = missing.run(true),
      failed = expect(pending).rejects.toMatchObject({
        code: "recovery_invalid",
      });
    await missing.admitted();
    missing.send("rows-ready", 2);
    await missing.replies(2);
    missing.finish();
    await failed;
    const fixture = setup(),
      success = fixture.run(true);
    await fixture.admitted();
    fixture.send("rows-ready", 2);
    await fixture.replies(2);
    fixture.send("image", 3, image());
    await fixture.replies(3);
    expect([...fixture.consumer.image.mock.calls[0]![0].bytes]).toEqual([
      0, 0, 0,
    ]);
    fixture.finish();
    expect((await success).images).toBe(1);
    const extra = setup(),
      tooMany = extra.run(true),
      rejected = expect(tooMany).rejects.toMatchObject({
        code: "recovery_invalid",
      });
    await extra.admitted();
    extra.send("rows-ready", 2);
    await extra.replies(2);
    extra.send("image", 3, image());
    await extra.replies(3);
    extra.send("image", 4, image());
    await rejected;
    expect(extra.consumer.image).toHaveBeenCalledOnce();
  });
  it("rejects false completion, wrong-job progress, repeated progress and unexpected ports", async () => {
    for (const kind of ["early", "counts", "job", "progress", "port"]) {
      const fixture = setup(),
        pending = fixture.run(),
        failed = expect(pending).rejects.toMatchObject({
          code: "recovery_invalid",
        });
      if (kind === "counts") {
        await fixture.admitted();
        fixture.send("rows-ready", 2);
        await fixture.replies(2);
        fixture.finish({ parts: 3 });
      } else if (kind === "job")
        fixture
          .current()
          .observer.message(
            { state: "progress", jobId: id(98), sequence: 1, phase: "copying" },
            [],
          );
      else if (kind === "progress") {
        fixture.progress(1);
        fixture.progress(1);
      } else if (kind === "port") {
        const channel = new MessageChannel(),
          close = vi.spyOn(channel.port1, "close");
        fixture.current().observer.message({}, [channel.port1]);
        expect(close).toHaveBeenCalledOnce();
        channel.port2.close();
      } else fixture.finish();
      await failed;
    }
  });
  it("erases transferred bytes even when an unexpected port makes the message invalid", async () => {
    const fixture = setup(),
      pending = fixture.run(true),
      failed = expect(pending).rejects.toMatchObject({
        code: "recovery_invalid",
      });
    await fixture.admitted();
    fixture.send("rows-ready", 2);
    await fixture.replies(2);
    const request = image(),
      channel = new MessageChannel();
    try {
      fixture.current().rpc!.postMessage(
        {
          operation: "image",
          jobId: fixture.current().command!.job.id,
          sequence: 3,
          ...request,
        },
        [channel.port2, request.bytes.buffer],
      );
      await failed;
      expect(fixture.consumer.image).not.toHaveBeenCalled();
      expect(fixture.received).toHaveLength(1);
      expect([...fixture.received[0]!]).toEqual([0, 0, 0]);
    } finally {
      channel.port1.close();
      channel.port2.close();
    }
  });
  it("bounds each callback even while progress arrives, then terminates an unresponsive Worker", async () => {
    vi.useFakeTimers();
    const fixture = setup(false),
      hold = deferred<void>();
    fixture.consumer.rowsReady.mockImplementation(() => hold.promise);
    const pending = fixture.run(),
      failed = expect(pending).rejects.toMatchObject({ code: "retry_later" });
    await fixture.admitted();
    fixture.send("rows-ready", 2);
    await vi.waitFor(() =>
      expect(fixture.consumer.rowsReady).toHaveBeenCalledOnce(),
    );
    await vi.advanceTimersByTimeAsync(5000);
    fixture.progress(1, "unlocking");
    await vi.advanceTimersByTimeAsync(5000);
    expect(fixture.consumer.rowsReady.mock.calls[0]![0].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(10000);
    await failed;
    expect(fixture.current().terminate).toHaveBeenCalledOnce();
    hold.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("allows the existing unlock window but bounds idle work and held-stage cancellation", async () => {
    vi.useFakeTimers();
    const fixture = setup(false),
      pending = fixture.run(),
      failed = expect(pending).rejects.toMatchObject({ code: "retry_later" });
    fixture.progress(1, "unlocking");
    await vi.advanceTimersByTimeAsync(119999);
    expect(fixture.current().terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10001);
    await failed;
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
    const next = setup(),
      running = next.run(),
      cancelled = expect(running).rejects.toMatchObject({ code: "cancelled" });
    await next.admitted();
    next.lifetime.abort();
    await cancelled;
    expect(next.current().terminate).toHaveBeenCalledOnce();
  });
});
