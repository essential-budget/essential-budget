import { describe, expect, it } from "vitest";
import {
  snapshotPreparationSchema,
  startSnapshotAssembly,
  nextSnapshotRead,
  appendSnapshotFragment,
} from "../src/backup-part.js";
import type { SnapshotPart } from "../src/backup-snapshot.js";
const id = "00000000-0000-4000-8000-000000000001";
const recipient = "age1" + "q".repeat(58);
const context = {
  generationId: id,
  recipient,
  rowCount: 10000,
  cursor: { row: 3, byte: 4 },
  limitBytes: 4194304,
  offsets: { account: 200 },
};
const fragment = (patch: Partial<SnapshotPart> = {}): SnapshotPart => ({
  state: "snapshot-part",
  generationId: id,
  recipient,
  entity: "account",
  offset: 200,
  rows: 1,
  byteCount: 5,
  bytes: "YWJjZAo=",
  sha256: "a".repeat(64),
  next: { row: 4, byte: 0 },
  ...patch,
});
describe("bounded snapshot part assembly decisions", () => {
  it("validates fenced requests and owns the initial context", () => {
    const input = {
      claim: { jobId: id, claimToken: id, claimFence: 1 },
      snapshot: context,
    };
    expect(snapshotPreparationSchema.parse(input)).toEqual(input);
    for (const invalid of [null, { ...context, limitBytes: 4194305 }])
      expect(() => startSnapshotAssembly(invalid)).toThrow();
    for (const invalid of [
      { ...input, actorId: id },
      { ...input, claim: { ...input.claim, claimFence: 0 } },
      { ...input, snapshot: { ...context, cursor: { row: 0, byte: 0 } } },
    ])
      expect(snapshotPreparationSchema.safeParse(invalid).success).toBe(false);
    const state = startSnapshotAssembly(context);
    expect(state.start).toEqual({ row: 3, byte: 4 });
    const request = nextSnapshotRead(state)!;
    request.cursor.row = 99;
    request.offsets.account = 999;
    expect(state.context).toEqual(context);
    state.context.offsets.account = 1000;
    expect(context.offsets.account).toBe(200);
  });
  it("combines fragments from the same entity and preserves source and caller state", () => {
    const first = startSnapshotAssembly(context);
    const before = structuredClone(first);
    const added = appendSnapshotFragment(first, fragment());
    expect(added.accepted).toBe(true);
    expect(first).toEqual(before);
    expect(added.assembly).toMatchObject({
      entity: "account",
      offset: 200,
      rows: 1,
      bytes: 5,
      reads: 1,
      start: { row: 3, byte: 4 },
      next: { row: 4, byte: 0 },
      stopped: false,
    });
    expect(nextSnapshotRead(added.assembly)).toMatchObject({
      cursor: { row: 4, byte: 0 },
      offsets: { account: 205 },
      limitBytes: 4194299,
    });
    const second = appendSnapshotFragment(
      added.assembly,
      fragment({
        offset: 205,
        rows: 0,
        next: { row: 4, byte: 5 },
      }),
    ).assembly;
    expect(second).toMatchObject({ offset: 200, rows: 1, bytes: 10, reads: 2 });
    expect(nextSnapshotRead(second)?.offsets.account).toBe(210);
  });
  it("discards next-entity lookahead without consuming its bytes or cursor", () => {
    const state = appendSnapshotFragment(
      startSnapshotAssembly(context),
      fragment(),
    ).assembly;
    const changed = appendSnapshotFragment(
      state,
      fragment({ entity: "budget", offset: 0, next: { row: 5, byte: 0 } }),
    );
    expect(changed.accepted).toBe(false);
    expect(changed.assembly).toEqual({ ...state, stopped: true });
    expect(nextSnapshotRead(changed.assembly)).toBeNull();
    expect(() =>
      appendSnapshotFragment(changed.assembly, fragment()),
    ).toThrow();
  });
  it("stops at the byte bound even without completing a row", () => {
    const initial = startSnapshotAssembly({ ...context, limitBytes: 5 });
    const state = appendSnapshotFragment(
      initial,
      fragment({ rows: 0, next: { row: 3, byte: 9 } }),
    ).assembly;
    expect(state).toMatchObject({
      bytes: 5,
      rows: 0,
      next: { row: 3, byte: 9 },
      stopped: true,
    });
    expect(nextSnapshotRead(state)).toBeNull();
    expect(() =>
      appendSnapshotFragment(initial, fragment({ byteCount: 6 })),
    ).toThrow();
  });
  it("bounds read work independently of total records and stops at the terminal cursor", () => {
    let state = startSnapshotAssembly(context);
    for (let i = 0; i < 8; i++)
      state = appendSnapshotFragment(
        state,
        fragment({ offset: 200 + 5 * i, next: { row: 4 + i, byte: 0 } }),
      ).assembly;
    expect(state).toMatchObject({
      bytes: 40,
      rows: 8,
      reads: 8,
      stopped: true,
      next: { row: 11, byte: 0 },
    });
    expect(nextSnapshotRead(state)).toBeNull();
    const last = appendSnapshotFragment(
      startSnapshotAssembly(context),
      fragment({ next: null }),
    ).assembly;
    expect(last).toMatchObject({ next: null, stopped: true, rows: 1 });
    expect(nextSnapshotRead(last)).toBeNull();
  });
});
