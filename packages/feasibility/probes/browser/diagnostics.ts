import { z } from "zod";

// Native browser tests observe these real DOM effects through accessibility.
// This module contains no application data or product behavior.
const downloadLink = document.querySelector("#archive-save");
const prepareCount = document.querySelector("#fixture-prepare-count");
const removeCount = document.querySelector("#fixture-remove-count");
const saveCount = document.querySelector("#fixture-save-count");
const capabilities = document.querySelector("#fixture-capabilities");
const inspect = document.querySelector("#fixture-inspect");
const storage = document.querySelector("#fixture-storage");
const archiveStatus = document.querySelector("#archive-status");
const diagnostic = document.querySelector("#fixture-diagnostic");
if (
  !(downloadLink instanceof HTMLAnchorElement) ||
  !prepareCount ||
  !removeCount ||
  !saveCount ||
  !capabilities ||
  !inspect ||
  !storage ||
  !archiveStatus ||
  !diagnostic
) {
  throw new Error("Missing fixture diagnostic controls");
}

const run = z.string().uuid().safeParse(location.hash.slice(1));
if (run.success) {
  const expectedFilename = `synthetic-recovery-${run.data}.zip`;
  new MutationObserver(() => {
    if (downloadLink.download !== expectedFilename)
      downloadLink.download = expectedFilename;
  }).observe(downloadLink, {
    attributes: true,
    attributeFilter: ["download", "hidden"],
  });
}

const counts = { prepare: 0, remove: 0, save: 0 };
const showEvents = () => {
  prepareCount.textContent = `Prepare click count: ${counts.prepare}`;
  removeCount.textContent = `Remove click count: ${counts.remove}`;
  saveCount.textContent = `Save click count: ${counts.save}`;
};
showEvents();
document.addEventListener(
  "click",
  (event) => {
    if (!(event.target instanceof Element)) return;
    const target = event.target.closest(
      "#archive-small, #archive-large, #archive-remove, #archive-save",
    );
    if (!target) return;
    counts[
      target.id === "archive-remove"
        ? "remove"
        : target.id === "archive-save"
          ? "save"
          : "prepare"
    ]++;
    showEvents();
  },
  true,
);
capabilities.textContent =
  `Storage capabilities: directory=${typeof navigator.storage?.getDirectory}; ` +
  `estimate=${typeof navigator.storage?.estimate}; locks=${typeof navigator.locks?.request}`;
inspect.addEventListener("click", () => {
  void (async () => {
    const root = await navigator.storage.getDirectory();
    let entries = 0;
    try {
      const directory = await root.getDirectoryHandle("eb-recovery-fixture");
      for await (const key of directory.keys()) if (key) entries++;
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError")
        throw error;
    }
    const marker =
      localStorage.getItem("eb.recovery.fixture.run") === null
        ? "absent"
        : "present";
    storage.textContent = `Fixture storage: entries=${entries}; marker=${marker}`;
  })().catch((error: unknown) => {
    storage.textContent = `Fixture inspection failed: ${error instanceof Error ? error.name : "unknown"}`;
  });
});

const report = () => {
  diagnostic.textContent =
    `Archive diagnostic: ${archiveStatus.textContent}; ` +
    `error=${archiveStatus.getAttribute("data-error") || "none"}; ` +
    `bytes=${archiveStatus.getAttribute("data-bytes") || "0"}`;
};
new MutationObserver(report).observe(archiveStatus, {
  subtree: true,
  childList: true,
  attributes: true,
});
report();
