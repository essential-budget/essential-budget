import { describe, expect, it } from "vitest";
import {
  captureArchiveEntryReservation,
  captureArchiveImageReservation,
  requireAvailableArchiveEntry,
  captureArchiveCatalogScan,
  requireArchiveCatalogConsumed,
} from "../src/archive-entry-index.js";
import { capturePortableZipLocator } from "../src/portable-zip-read.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const locator = () => ({
  name: "key.age",
  centralOffset: 500,
  centralBytes: 73,
});
describe("opaque recovery entry index", () => {
  it("keeps image object identities separate from archive entry names", () => {
    const image = captureArchiveImageReservation(id(1), id(2));
    expect(image).toEqual({ jobId: id(1), name: "image:" + id(2) });
    expect(Object.isFrozen(image)).toBe(true);
    expect(() => captureArchiveImageReservation("foreign", id(2))).toThrow();
    for (const value of ["../foreign", "image:" + id(2), id(2) + ".age"])
      expect(() => captureArchiveImageReservation(id(1), value)).toThrow();
  });
  it("requires both recovery roots in a complete scan and exact later consumption", () => {
    const completed = captureArchiveCatalogScan({
      entries: 3,
      key: true,
      manifest: true,
    });
    expect(Object.isFrozen(completed)).toBe(true);
    expect(completed.entries).toBe(3);
    for (const patch of [
      { entries: 1 },
      { entries: Infinity },
      { key: false },
      { manifest: false },
      { extra: true },
    ])
      expect(() =>
        captureArchiveCatalogScan({
          entries: 3,
          key: true,
          manifest: true,
          ...patch,
        }),
      ).toThrow("recovery_invalid");
    expect(() => requireArchiveCatalogConsumed(3, 3)).not.toThrow();
    for (const [entries, consumed] of [
      [1, 1],
      [3, -1],
      [3, 2],
      [3, 4],
    ])
      expect(() =>
        requireArchiveCatalogConsumed(entries!, consumed!),
      ).toThrow();
  });
  it("captures strict immutable offsets without retaining caller references", () => {
    const input = locator(),
      entry = captureArchiveEntryReservation(id(1), input);
    input.centralOffset = 800;
    expect(entry).toEqual({
      jobId: id(1),
      name: "key.age",
      consumed: false,
      locator: locator(),
    });
    expect(Object.isFrozen(entry)).toBe(true);
    expect(Object.isFrozen(entry.locator)).toBe(true);
    const selected = requireAvailableArchiveEntry(entry, id(1), "key.age");
    expect(selected).toEqual(locator());
    expect(Object.isFrozen(selected)).toBe(true);
    expect(
      capturePortableZipLocator({
        ...locator(),
        centralOffset: 2 ** 32,
        centralBytes: 81,
      }).centralOffset,
    ).toBe(2 ** 32);
  });
  it("refuses unsafe locations, noncanonical names, wrong lengths and extra metadata", () => {
    for (const patch of [
      { centralOffset: 0 },
      { centralOffset: -1 },
      { centralOffset: 1.5 },
      { centralOffset: Number.MAX_SAFE_INTEGER },
      { centralBytes: 72 },
      { centralBytes: 115 },
      { centralBytes: 74 },
      { name: "../key.age" },
      { plaintext: "forbidden" },
    ])
      expect(() =>
        captureArchiveEntryReservation(id(1), { ...locator(), ...patch }),
      ).toThrow();
    expect(() =>
      captureArchiveEntryReservation("foreign", locator()),
    ).toThrow();
  });
  it("refuses missing, corrupted, substituted and consumed records", () => {
    const entry = captureArchiveEntryReservation(id(1), locator());
    for (const value of [
      undefined,
      {},
      { ...entry, consumed: true },
      { ...entry, consumed: "false" },
      { ...entry, jobId: id(2) },
      { ...entry, name: "manifest.age" },
      { ...entry, secret: "forbidden" },
      {
        ...entry,
        name: "manifest.age",
        locator: { ...locator(), name: "manifest.age", centralBytes: 78 },
      },
    ])
      expect(() =>
        requireAvailableArchiveEntry(value, id(1), "key.age"),
      ).toThrow("recovery_invalid");
    expect(() =>
      requireAvailableArchiveEntry(entry, "foreign", "key.age"),
    ).toThrow();
    expect(() =>
      requireAvailableArchiveEntry(entry, id(1), "../key.age"),
    ).toThrow();
  });
});
