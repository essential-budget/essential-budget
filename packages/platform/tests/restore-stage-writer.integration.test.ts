import { afterEach, describe, expect, it, vi } from "vitest";
import { portableBytesSha256 } from "@essential-budget/core/portable-cipher";
import { platformError } from "@essential-budget/core/errors";
import { createRestoreStageWriter } from "../src/restore-stage-writer.js";
import { setup, id } from "./restore-stage-fixture.js";
function writer() {
  const h = setup(),
    owner = new AbortController();
  const held = {
    stageId: id(2),
    signal: owner.signal,
    assertActive() {
      if (owner.signal.aborted) throw platformError("cancelled");
      h.scope.captureSession(h.context);
    },
  };
  return {
    ...h,
    owner,
    writer: createRestoreStageWriter({
      context: h.context,
      held,
      staging: h.staging,
    }),
  };
}
async function data(size = 65539) {
  const bytes = Uint8Array.from({ length: size }, (_, i) => i % 256);
  return {
    bytes,
    part: {
      kind: "data",
      entity: "budget",
      id: id(7),
      offset: 12,
      rows: 1,
      plaintextBytes: size,
      plaintextSha256: await portableBytesSha256(bytes),
      ciphertextBytes: size + 100,
      ciphertextSha256: "a".repeat(64),
    },
  };
}
async function consume(progress: AsyncIterable<void>) {
  let count = 0;
  const iterator = progress[Symbol.asyncIterator]();
  while (!(await iterator.next()).done) count++;
  return count;
}
afterEach(() => vi.useRealTimers());
describe("bounded committed restore staging", () => {
  it("owns immutable part bytes, appends exact chunks, seals, projects and reviews without publication", async () => {
    const h = writer(),
      source = await data(),
      original = source.bytes.slice();
    const writing = h.writer.append(source.part, source.bytes);
    expect(await writing.next()).toEqual({ done: false, value: undefined });
    source.bytes.fill(0);
    expect(await writing.next()).toEqual({ done: false, value: undefined });
    expect(await writing.next()).toEqual({ done: true, value: undefined });
    const chunks = h.stage.mock.calls.map((c) => c[1]);
    expect(
      chunks.map((c) => (c.operation === "append" ? c.offset : null)),
    ).toEqual([12, 65548]);
    expect(
      Buffer.concat(
        chunks.map((c) =>
          Buffer.from(c.operation === "append" ? c.payload : "", "base64"),
        ),
      ),
    ).toEqual(Buffer.from(original));
    await h.writer.finish();
    expect(await consume(h.writer.project([id(2), id(3)]))).toBe(5);
    expect(
      h.stage.mock.calls
        .filter((c) => c[1].operation === "project")
        .map((c) => c[1]),
    ).toEqual(
      [0, 64, 128].map((offset) => ({
        operation: "project",
        stageId: id(2),
        offset,
      })),
    );
    expect(await h.writer.review()).toMatchObject({
      state: "reviewed",
      validation: { state: "native-validated" },
    });
    expect(h.stage.mock.calls.every((c) => c[2]!.signal!.aborted)).toBe(true);
    expect(h.owner.signal.aborted).toBe(false);
  });
  it("refuses malformed, mismatched and tampered plaintext before staging writes", async () => {
    const h = writer(),
      source = await data(10);
    for (const [part, bytes, code] of [
      [{}, source.bytes, "invalid_input"],
      [source.part, new Uint8Array(11), "invalid_input"],
      [
        { ...source.part, plaintextSha256: "b".repeat(64) },
        source.bytes,
        "recovery_invalid",
      ],
    ] as const)
      await expect(consume(h.writer.append(part, bytes))).rejects.toMatchObject(
        { code },
      );
    expect(h.stage).not.toHaveBeenCalled();
    expect(await consume(h.writer.append(source.part, source.bytes))).toBe(1);
  });
  it("excludes overlapping writers and releases admission when a progress consumer closes", async () => {
    const h = writer(),
      source = await data(),
      writing = h.writer.append(source.part, source.bytes);
    await writing.next();
    await expect(h.writer.finish()).rejects.toMatchObject({
      code: "retry_later",
    });
    await writing.return();
    await h.writer.finish();
    expect(h.stage.mock.calls.map((c) => c[1].operation)).toEqual([
      "append",
      "finish",
    ]);
    const projecting = h.writer.project([id(2)]);
    await projecting.next();
    await projecting.return();
    await h.writer.review();
  });
  it("keeps exact replay input after an uncertain write and bounds a stalled request", async () => {
    const h = writer(),
      source = await data(10);
    vi.useFakeTimers();
    h.stage.mockImplementationOnce(() => new Promise(() => {}));
    const attempted = consume(h.writer.append(source.part, source.bytes));
    const checked = expect(attempted).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    // Crypto resolves independently of fake timers; wait until the real write is admitted.
    await vi.waitFor(() => expect(h.stage).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(10000);
    await checked;
    expect(vi.getTimerCount()).toBe(0);
    expect(await consume(h.writer.append(source.part, source.bytes))).toBe(1);
    expect(h.stage.mock.calls[0]![1]).toEqual(h.stage.mock.calls[1]![1]);
  });
  it("cancels in-flight work and refuses late results or further writes", async () => {
    const h = writer(),
      source = await data(10);
    let finish: (value: Awaited<ReturnType<typeof h.stage>>) => void = () => {};
    h.stage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const running = consume(h.writer.append(source.part, source.bytes));
    const checked = expect(running).rejects.toMatchObject({
      code: "cancelled",
    });
    await vi.waitFor(() => expect(h.stage).toHaveBeenCalledOnce());
    h.owner.abort();
    await checked;
    finish({
      operation: "append",
      stageId: id(2),
      entity: "budget",
      nextOffset: 22,
      rows: 1,
      pendingBytes: 0,
    });
    await expect(h.writer.finish()).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(h.stage).toHaveBeenCalledOnce();
  });
  it("refuses mismatched chunk replies, stalled projection and changed selected row totals", async () => {
    const source = await data(10);
    for (const patch of [
      { stageId: id(99) },
      { entity: "account" },
      { nextOffset: 23 },
    ] as const) {
      const h = writer();
      h.stage.mockResolvedValueOnce({
        operation: "append",
        stageId: id(2),
        entity: "budget",
        nextOffset: 22,
        rows: 1,
        pendingBytes: 0,
        ...patch,
      });
      await expect(
        consume(h.writer.append(source.part, source.bytes)),
      ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
    }
    for (const patch of [{ processed: 0, nextOffset: 0 }, { rows: 131 }]) {
      const h = writer(),
        projecting = h.writer.project([id(2)]);
      await projecting.next();
      await projecting.next();
      h.stage.mockResolvedValueOnce({
        operation: "project",
        stageId: id(2),
        offset: 0,
        processed: 64,
        nextOffset: 64,
        rows: 130,
        state: "projecting",
        ...patch,
      });
      await expect(projecting.next()).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      await h.writer.finish();
    }
  });
  it("resumes acknowledged projection after closure instead of replaying earlier batches", async () => {
    const h = writer(),
      projecting = h.writer.project([id(2), id(3)]);
    await projecting.next();
    await projecting.next();
    await projecting.next();
    await projecting.next();
    expect(h.lease.projectionOffset).toBe(128);
    await projecting.return();
    expect(await consume(h.writer.project([id(2), id(3)]))).toBe(3);
    expect(
      h.stage.mock.calls
        .filter((c) => c[1].operation === "project")
        .map((c) => c[1]),
    ).toEqual(
      [0, 64, 128].map((offset) => ({
        operation: "project",
        stageId: id(2),
        offset,
      })),
    );
    expect(await consume(h.writer.project([id(2), id(3)]))).toBe(3);
    expect(h.stage.mock.calls.at(-1)![1]).toEqual({
      operation: "project",
      stageId: id(2),
      offset: 130,
    });
  });
  it("erases owned plaintext immediately when an idle progress consumer loses its session", async () => {
    const h = writer(),
      source = await data(),
      owned = source.bytes.slice(),
      original = source.bytes.slice();
    vi.spyOn(source.bytes, "slice").mockReturnValue(owned);
    const writing = h.writer.append(source.part, source.bytes);
    await writing.next();
    expect(owned.some((byte) => byte !== 0)).toBe(true);
    h.owner.abort();
    expect(owned.every((byte) => byte === 0)).toBe(true);
    expect(source.bytes).toEqual(original);
    await expect(writing.next()).rejects.toMatchObject({ code: "cancelled" });
  });
});
