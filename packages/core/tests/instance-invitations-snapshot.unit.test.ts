import { expect, it } from "vitest";
import { assembleInstanceInvitationsPages } from "../src/instance-invitations-snapshot.js";
import { instanceInvitationsPageSchema } from "../src/instance-invitations.js";
import { id } from "./fixtures.js";

const stamp = "2026-11-15T00:00:00.000Z";
const cursor = (n: number) => ({ id: id(n), createdAt: stamp });
function page(n: number) {
  return instanceInvitationsPageSchema.parse({
    actorId: id(100),
    instanceId: id(200),
    scopeRevision: 17,
    totalCount: 3,
    after: n === 1 ? null : cursor(n - 1),
    nextAfter: n === 3 ? null : cursor(n),
    items: [
      {
        id: id(n),
        createdBy: id(100),
        createdAt: stamp,
        expiresAt: "2026-11-22T00:00:00.000Z",
        acceptedAt: null,
        revokedAt: null,
        declinedAt: null,
        version: 1,
      },
    ],
  });
}
it("assembles partial and complete lifecycle without losing exact identity, revision or progress", () => {
  for (const count of [1, 2, 3]) {
    const snapshot = assembleInstanceInvitationsPages(
      Array.from({ length: count }, (_, n) => page(n + 1)),
      id(100),
      id(200),
    );
    expect(snapshot).toMatchObject({
      actorId: id(100),
      instanceId: id(200),
      scopeRevision: 17,
      totalCount: 3,
    });
    expect(snapshot.items.map((row) => row.id)).toEqual(
      Array.from({ length: count }, (_, n) => id(n + 1)),
    );
    expect(snapshot.nextAfter).toEqual(count === 3 ? null : cursor(count));
    expect(snapshot).not.toHaveProperty("after");
  }
});
it("represents an authorized empty result", () => {
  expect(
    assembleInstanceInvitationsPages(
      [{ ...page(1), items: [], totalCount: 0, nextAfter: null }],
      id(100),
      id(200),
    ),
  ).toMatchObject({ items: [], totalCount: 0, nextAfter: null });
});
it("freezes detached lifecycle and cursor without freezing caller-owned objects", () => {
  const source = page(1),
    before = structuredClone(source);
  const snapshot = assembleInstanceInvitationsPages([source], id(100), id(200));
  for (const value of [
    snapshot,
    snapshot.items,
    snapshot.items[0],
    snapshot.nextAfter,
  ])
    expect(Object.isFrozen(value)).toBe(true);
  expect(snapshot.items[0]).not.toBe(source.items[0]);
  expect(snapshot.nextAfter).not.toBe(source.nextAfter);
  expect(source).toEqual(before);
  expect(Object.isFrozen(source.items[0])).toBe(false);
  expect(() => Object.assign(snapshot.items[0]!, { version: 2 })).toThrow();
  source.items[0]!.version = 2;
  expect(snapshot.items[0]!.version).toBe(1);
});
it.each([null, {}, [], [null], [page(2)]])(
  "rejects malformed or noninitial pages %#",
  (input) => {
    expect(() =>
      assembleInstanceInvitationsPages(input, id(100), id(200)),
    ).toThrow();
  },
);
it.each([
  ["invalid", id(200)],
  [id(101), id(200)],
  [id(100), "invalid"],
  [id(100), id(201)],
])("rejects invalid or foreign identity %#", (actor, instance) => {
  expect(() =>
    assembleInstanceInvitationsPages([page(1)], actor, instance),
  ).toThrow();
});
it("refuses further pages after terminal progress", () => {
  expect(() =>
    assembleInstanceInvitationsPages(
      [page(1), page(2), page(3), page(3)],
      id(100),
      id(200),
    ),
  ).toThrow("invalid_input");
});
it.each([
  { scopeRevision: 18 },
  { actorId: id(101) },
  { instanceId: id(201) },
  { after: cursor(0) },
  { totalCount: 4 },
  { nextAfter: null },
])("rejects mixed or incomplete continuation %#", (patch) => {
  expect(() =>
    assembleInstanceInvitationsPages(
      [page(1), { ...page(2), ...patch }],
      id(100),
      id(200),
    ),
  ).toThrow("invalid_input");
});
it("rejects a repeated ID across valid pages even with a different timestamp", () => {
  const last = page(3);
  last.items[0]!.id = id(1);
  last.items[0]!.createdAt = "2026-11-14T00:00:00.000Z";
  expect(instanceInvitationsPageSchema.safeParse(last).success).toBe(true);
  expect(() =>
    assembleInstanceInvitationsPages(
      [page(1), page(2), last],
      id(100),
      id(200),
    ),
  ).toThrow("invalid_input");
});
