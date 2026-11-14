import { expect, it } from "vitest";
import { optimisticInvitationBlockRemovals } from "../src/invitation-block-state.js";
import { invitationBlockCommandSchema } from "../src/invitation-blocks.js";
import { id } from "./fixtures.js";

const block = {
  id: id(800),
  blockedUserId: id(2),
  blockedEmail: null,
  reason: "manual",
  createdAt: "2026-11-14T00:00:00.000Z",
  version: 1,
};
const listing = { actorId: id(1), scopeRevision: 4, blocks: [block] };
const remove = invitationBlockCommandSchema.parse({
  command: "invitation-block.remove",
  requestId: id(1001),
  blockedUserId: id(2),
  blockId: id(800),
  expectedVersion: 1,
});
const add = invitationBlockCommandSchema.parse({
  command: "invitation-block.add",
  requestId: id(1000),
  blockedUserId: id(2),
  reason: "manual",
});

it("hides only an exact pending removal without changing confirmed rows or another block", () => {
  const input = {
    ...listing,
    blocks: [block, { ...block, id: id(801), blockedUserId: id(3) }],
  };
  const before = structuredClone(input);
  expect(optimisticInvitationBlockRemovals(input, [remove])).toEqual([
    input.blocks[1],
  ]);
  expect(input).toEqual(before);
});
it.each([
  { ...remove, blockId: id(801) },
  { ...remove, blockedUserId: id(3) },
  { ...remove, expectedVersion: 2 },
])("preserves a re-block or another row/version %#", (command) => {
  expect(optimisticInvitationBlockRemovals(listing, [command])).toEqual([
    block,
  ]);
});
it("never invents an accepted block row for a pending add", () => {
  expect(optimisticInvitationBlockRemovals(listing, [add])).toEqual([block]);
  expect(
    optimisticInvitationBlockRemovals({ ...listing, blocks: [] }, [add]),
  ).toEqual([]);
});
it("returns detached immutable rows and an immutable empty list", () => {
  const input = structuredClone(listing),
    result = optimisticInvitationBlockRemovals(input, []);
  expect(result).toEqual([block]);
  expect(result).not.toBe(input.blocks);
  expect(result[0]).not.toBe(input.blocks[0]);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result[0])).toBe(true);
  expect(
    Object.isFrozen(optimisticInvitationBlockRemovals(listing, [remove])),
  ).toBe(true);
  input.blocks[0]!.version = 2;
  expect(result[0]!.version).toBe(1);
});
it("refuses malformed confirmed state and untrusted extra command fields", () => {
  expect(() => optimisticInvitationBlockRemovals(null, [])).toThrow();
  expect(() =>
    optimisticInvitationBlockRemovals(listing, [
      Object.assign({}, remove, { privateStatus: true }),
    ]),
  ).toThrow();
});
