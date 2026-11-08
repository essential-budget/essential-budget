import {
  openBrowserArchiveSelection,
  type ArchiveSelectionEnvironment,
} from "../src/browser-archive-selection.js";
import { indexBrowserArchiveSelection } from "../src/browser-archive-catalog.js";
import { writePortableZipEntry } from "../src/portable-zip.js";
import { encodePortableZipEnd } from "@essential-budget/core/portable-zip";
import { platformErrorSchema } from "@essential-budget/core/errors";
import { assertArchiveSelectionAbsent } from "./archive-selection-fixture.js";
declare const navigator: Pick<ArchiveSelectionEnvironment, "storage" | "locks">;
declare const indexedDB: ArchiveSelectionEnvironment["indexedDB"];
declare const FileReader: {
  new (): ReturnType<ArchiveSelectionEnvironment["createReader"]>;
};
const signal = () => new AbortController().signal;
const id = (n: number) =>
  `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
function check(value: boolean, message: string): asserts value {
  if (!value) throw new Error("Catalog fixture: " + message);
}
async function failure(work: () => unknown | Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    return platformErrorSchema.parse(error).code;
  }
  throw new Error("Catalog fixture: expected failure");
}
async function fixture(kind: string) {
  const count = kind === "many" ? 261 : 3;
  const entries = Array.from({ length: count }, (_, n) => ({
    name:
      n === 0
        ? "key.age"
        : n === 1 && kind !== "missing"
          ? "manifest.age"
          : id(100 + n) + ".age",
    bytes: new Uint8Array([n % 251, (n + 1) % 251]),
  }));
  if (kind === "duplicate") entries[2]!.name = "key.age";
  const parts: Uint8Array<ArrayBuffer>[] = [],
    central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const entry of entries) {
    const written = await writePortableZipEntry(
      { ...entry, offset },
      async (bytes) => {
        parts.push(new Uint8Array(bytes));
      },
      signal(),
    );
    offset += written.localBytes;
    central.push(written.central);
  }
  const end = encodePortableZipEnd({
    entries: count,
    offset,
    bytes: central.reduce((total, bytes) => total + bytes.length, 0),
  });
  const bytes = new Uint8Array(
    offset +
      central.reduce((total, bytes) => total + bytes.length, 0) +
      end.length +
      (kind === "trailing" ? 1 : 0),
  );
  let at = 0;
  for (const part of [...parts, ...central, end]) {
    bytes.set(part, at);
    at += part.length;
  }
  if (kind === "crc") bytes[57] = bytes[57]! ^ 1;
  return { file: new File([bytes], "synthetic.zip"), entries };
}
export async function executeArchiveCatalogProbe(kind: string, runId: string) {
  const owner = new AbortController(),
    made = await fixture(kind);
  const selected = await openBrowserArchiveSelection(
    {
      storage: navigator.storage,
      locks: navigator.locks,
      indexedDB,
      createReader: () => new FileReader(),
    },
    {
      id: runId,
      owner: {
        connectionId: id(1),
        mode: "hosted",
        instanceId: id(2),
        userId: id(3),
        generation: 1,
      },
      createdAt: 1000,
      state: "active",
    },
    made.file,
    owner.signal,
  );
  let catalog:
    Awaited<ReturnType<typeof indexBrowserArchiveSelection>> | undefined;
  let code = "verified",
    recovered = 0,
    indexed = 0;
  try {
    if (kind === "cancel-scan") {
      code = await failure(() =>
        indexBrowserArchiveSelection({
          ...selected,
          async reserveEntry(locator, active) {
            const reserved = await selected.reserveEntry(locator, active);
            indexed++;
            if (indexed === 2) owner.abort();
            return reserved;
          },
        }),
      );
    } else if (["missing", "duplicate", "trailing"].includes(kind)) {
      code = await failure(() => indexBrowserArchiveSelection(selected));
    } else {
      catalog = await indexBrowserArchiveSelection(selected);
      const current = catalog;
      check(current.entries === made.entries.length, "complete entry count");
      check(
        (await failure(() => current.assertComplete())) === "recovery_invalid",
        "premature completion refused",
      );
      if (kind === "crc") {
        code = await failure(() => current.read("key.age", signal()));
      } else if (kind === "reuse") {
        await current.read("key.age", signal());
        code = await failure(() => current.read("key.age", signal()));
        check(
          (await failure(() => current.read("manifest.age", signal()))) ===
            "cancelled",
          "failed catalog remains terminal",
        );
      } else if (kind === "cancel-read" || kind === "request-cancel") {
        const request = new AbortController();
        const reading = current.read("key.age", request.signal);
        if (kind === "cancel-read") owner.abort();
        else request.abort();
        code = await failure(() => reading);
      } else if (kind === "concurrency") {
        const first = current.read("key.age", signal());
        check(
          (await failure(() => current.read("manifest.age", signal()))) ===
            "retry_later",
          "bounded extraction admission",
        );
        check(
          (await failure(() => current.assertComplete())) === "retry_later",
          "pending extraction cannot complete catalog",
        );
        await first;
        const cancelled = new AbortController();
        cancelled.abort();
        check(
          (await failure(() =>
            current.read("manifest.age", cancelled.signal),
          )) === "cancelled",
          "cancelled request does not consume entry",
        );
        await current.read("manifest.age", signal());
        await current.read(made.entries[2]!.name, signal());
        current.assertComplete();
        recovered = 3;
      } else {
        for (const entry of [...made.entries].reverse()) {
          const bytes = await current.read(entry.name, signal());
          check(
            bytes.length === entry.bytes.length &&
              bytes.every((byte, n) => byte === entry.bytes[n]),
            "reverse indexed exact CRC extraction",
          );
          recovered++;
        }
        current.assertComplete();
      }
    }
  } finally {
    let cleanup: string = "pending";
    for (let n = 0; n < 8 && cleanup === "pending"; n++)
      cleanup = await (catalog?.dispose() ?? selected.dispose());
    check(cleanup === "complete", "catalog cleanup complete");
    await assertArchiveSelectionAbsent(runId);
  }
  return { state: "ok", code, recovered, indexed, cleanup: true };
}
