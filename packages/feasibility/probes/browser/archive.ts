import { z } from "zod";

const controls = document.querySelector("#archive-controls");
const status = document.querySelector("#archive-status");
const cancel = document.querySelector("#archive-cancel");
const save = document.querySelector("#archive-save");
if (
  !controls ||
  !status ||
  !(cancel instanceof HTMLButtonElement) ||
  !(save instanceof HTMLAnchorElement)
) {
  throw new Error("Missing archive fixture controls");
}
const response = z.discriminatedUnion("status", [
  z.object({
    status: z.enum(["streaming", "verifying", "ready"]),
    bytes: z.number().int().nonnegative(),
  }),
  z.object({
    status: z.enum([
      "invalid-request",
      "insufficient-storage",
      "archive-failed",
      "storage-write-failed",
      "canceled",
    ]),
    errorKind: z.string().max(100).optional(),
  }),
]);
let active:
  | { run: string; worker: Worker; timer: ReturnType<typeof setTimeout> }
  | undefined;
let retainedRun: string | undefined;
let objectUrl: string | undefined;
const markerKey = "eb.recovery.fixture.run";
let initialized = false;

const cleanup = async (run: string) => {
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle("eb-recovery-fixture", {
    create: true,
  });
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await directory.removeEntry(run, { recursive: true });
      if (localStorage.getItem(markerKey) === run)
        localStorage.removeItem(markerKey);
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") {
        if (localStorage.getItem(markerKey) === run)
          localStorage.removeItem(markerKey);
        return;
      }
      if (attempt === 19) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
};

const finish = async (outcome: string, remove: boolean) => {
  const current = active;
  active = undefined;
  current?.worker.terminate();
  clearTimeout(current?.timer);
  cancel.disabled = true;
  try {
    if (remove && current) await cleanup(current.run);
  } catch (error) {
    retainedRun = current?.run;
    status.setAttribute(
      "data-error",
      error instanceof Error ? error.name : "unknown",
    );
    throw error;
  } finally {
    controls.removeAttribute("disabled");
  }
  status.textContent = outcome;
};

const start = async (bytes: number, corruptReadback: boolean) => {
  if (active || !initialized) return;
  controls.setAttribute("disabled", "");
  status.textContent = "preparing";
  status.removeAttribute("data-error");
  save.hidden = true;
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = undefined;
  if (retainedRun) await cleanup(retainedRun);
  retainedRun = undefined;
  const run = crypto.randomUUID();
  localStorage.setItem(markerKey, run);
  status.setAttribute("data-run", run);
  status.setAttribute("data-bytes", "0");
  const worker = new Worker(new URL("./archive.worker.ts", import.meta.url), {
    type: "module",
  });
  const timer = setTimeout(() => {
    if (active?.run !== run) return;
    void finish("timed-out", true).catch(() => {
      status.textContent = "cleanup-failed";
    });
  }, 120000);
  active = { run, worker, timer };
  cancel.disabled = false;
  worker.onerror = (event) => {
    event.preventDefault();
    if (active?.run !== run) return;
    void finish("worker-failed", true).catch(() => {
      status.textContent = "cleanup-failed";
    });
  };
  const receive = async (event: MessageEvent<unknown>) => {
    if (active?.run !== run) return;
    const parsed = response.safeParse(event.data);
    if (!parsed.success) return finish("worker-failed", true);
    const message = parsed.data;
    if (message.status === "streaming" || message.status === "verifying") {
      status.textContent = message.status;
      status.setAttribute("data-bytes", String(message.bytes));
    } else if (message.status === "ready") {
      const root = await navigator.storage.getDirectory();
      const directory = await root.getDirectoryHandle("eb-recovery-fixture");
      const owned = await directory.getDirectoryHandle(run);
      const file = await (await owned.getFileHandle("archive.zip")).getFile();
      if (active?.run !== run) return;
      if (file.size !== message.bytes) return finish("size-mismatch", true);
      retainedRun = run;
      objectUrl = URL.createObjectURL(file);
      save.href = objectUrl;
      save.download = "synthetic-recovery.zip";
      save.hidden = false;
      status.setAttribute("data-bytes", String(file.size));
      await finish("ready", false);
    } else {
      if ("errorKind" in message && message.errorKind)
        status.setAttribute("data-error", message.errorKind);
      await finish(message.status, true);
    }
  };
  worker.onmessage = (event: MessageEvent<unknown>) => {
    void receive(event).catch(() => {
      if (active?.run !== run) return;
      void finish("archive-failed", true).catch(() => {
        status.textContent = "cleanup-failed";
      });
    });
  };
  worker.onmessageerror = () => {
    if (active?.run !== run) return;
    void finish("worker-failed", true).catch(() => {
      status.textContent = "cleanup-failed";
    });
  };
  worker.postMessage({ run, bytes, corruptReadback });
};

const startRequested = (bytes: number, corruptReadback = false) => {
  void start(bytes, corruptReadback)
    .catch(async () => {
      if (active) await finish("archive-failed", true);
      else {
        controls.removeAttribute("disabled");
        status.textContent = "archive-failed";
      }
    })
    .catch(() => {
      status.textContent = "cleanup-failed";
    });
};
document
  .querySelector("#archive-small")
  ?.addEventListener("click", () => startRequested(128 * 1024 * 1024));
document
  .querySelector("#archive-large")
  ?.addEventListener("click", () => startRequested(1_000_000_000));
document
  .querySelector("#archive-corrupt")
  ?.addEventListener("click", () => startRequested(128 * 1024 * 1024, true));
cancel.addEventListener("click", () => {
  if (!active) return;
  clearTimeout(active.timer);
  cancel.disabled = true;
  active.worker.postMessage({ cancel: true });
  active.timer = setTimeout(() => {
    void finish("cancel-timeout", true).catch(() => {
      status.textContent = "cleanup-failed";
    });
  }, 5000);
});
document.querySelector("#archive-remove")?.addEventListener("click", () => {
  void (async () => {
    if (active) return;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    save.hidden = true;
    if (retainedRun) await cleanup(retainedRun);
    retainedRun = undefined;
    status.textContent = "removed";
  })().catch(() => {
    status.textContent = "cleanup-failed";
  });
});
window.addEventListener("pagehide", () => {
  active?.worker.terminate();
  clearTimeout(active?.timer);
  if (objectUrl) URL.revokeObjectURL(objectUrl);
});

// Only a random disposable run identifier persists. A lock prevents a second tab
// from removing a first tab's active fixture during bootstrap recovery.
if (!navigator.locks || typeof navigator.storage?.getDirectory !== "function") {
  status.textContent = "unsupported-storage";
} else
  void navigator.locks
    .request("eb-recovery-fixture", async () => {
      const previous = localStorage.getItem(markerKey);
      if (previous !== null) {
        const parsed = z.string().uuid().safeParse(previous);
        if (!parsed.success) throw new Error("Invalid disposable run marker");
        await cleanup(parsed.data);
      }
      initialized = true;
      controls.removeAttribute("disabled");
      status.textContent = "idle";
      await new Promise<void>((resolve) =>
        window.addEventListener("pagehide", () => resolve(), { once: true }),
      );
    })
    .catch(() => {
      status.textContent = "cleanup-failed";
    });
