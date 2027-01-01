interface PwaWorker extends EventTarget {
  readonly state: ServiceWorkerState;
  postMessage(value: unknown): void;
}
interface PwaRegistration extends EventTarget {
  readonly waiting: PwaWorker | null;
  readonly installing: PwaWorker | null;
  readonly active: PwaWorker | null;
}
interface PwaWorkers extends EventTarget {
  readonly controller: PwaWorker | null;
  register(url: string, options: RegistrationOptions): Promise<PwaRegistration>;
}
interface PwaSnapshot {
  phase: "starting" | "ready" | "failed" | "unsupported";
  update: boolean;
  dismissed: boolean;
  applying: boolean;
}
/** One page-wide owner. Registration never contains account or financial state;
 * every reload requires an explicit user action, including cross-tab updates. */
export function createPwaSession(input: {
  workers: PwaWorkers | undefined;
  base: URL;
  reload(): void;
}) {
  const workers = input.workers,
    base = new URL(input.base),
    reload = input.reload;
  const listeners = new Set<() => void>();
  let snapshot: Readonly<PwaSnapshot> = Object.freeze({
    phase: workers ? "starting" : "unsupported",
    update: false,
    dismissed: false,
    applying: false,
  });
  let closed = false,
    attempt = 0,
    accepted = false;
  let registration: PwaRegistration | undefined;
  let previousController = workers?.controller ?? null;
  let reloadNeeded = false;
  let observation = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lifetime = new AbortController();
  function publish(change: Partial<PwaSnapshot>) {
    if (closed) return;
    snapshot = Object.freeze({ ...snapshot, ...change });
    for (const listener of listeners) listener();
  }
  function failure() {
    clearTimeout(timer);
    publish({ phase: "failed", applying: false, dismissed: false });
  }
  function changed() {
    if (closed || !workers?.controller) return;
    const previous = previousController;
    previousController = workers.controller;
    if (accepted) {
      accepted = false;
      clearTimeout(timer);
      reload();
    } else if (previous !== null && previous !== workers.controller) {
      reloadNeeded = true;
      publish({ phase: "ready", update: true, dismissed: false });
    } else {
      clearTimeout(timer);
      publish({ phase: "ready" });
    }
  }
  workers?.addEventListener("controllerchange", changed, {
    signal: lifetime.signal,
  });
  async function start() {
    if (closed || !workers) return;
    const current = ++attempt;
    observation.abort();
    observation = new AbortController();
    registration = undefined;
    accepted = false;
    clearTimeout(timer);
    publish({
      phase: "starting",
      update: false,
      dismissed: false,
      applying: false,
    });
    let expired = false;
    timer = setTimeout(() => {
      expired = true;
      failure();
    }, 10000);
    try {
      const registered = await workers.register(new URL("sw.js", base).href, {
        scope: base.href,
        updateViaCache: "none",
      });
      if (closed || current !== attempt || expired) return;
      registration = registered;
      const observed = new Set<PwaWorker>();
      const inspect = () => {
        if (closed || current !== attempt || expired) return;
        const installing = registered.installing;
        if (installing && !observed.has(installing)) {
          observed.add(installing);
          installing.addEventListener("statechange", inspect, {
            signal: observation.signal,
          });
        }
        // The first worker also waits briefly before it activates. Only a worker waiting
        // behind an active one is a new version.
        const update =
          registered.waiting !== null && registered.active !== null;
        if (update || registered.active?.state === "activated") {
          clearTimeout(timer);
          publish({
            phase: "ready",
            update: update || reloadNeeded,
            dismissed: false,
          });
        } else if (installing?.state === "redundant") failure();
      };
      registered.addEventListener("updatefound", inspect, {
        signal: observation.signal,
      });
      inspect();
    } catch {
      if (!closed && current === attempt && !expired) failure();
    }
  }
  void start();
  return Object.freeze({
    read: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    retry: start,
    dismiss() {
      publish({ dismissed: true });
    },
    apply() {
      if (closed || !snapshot.update || snapshot.applying) return;
      const waiting = registration?.waiting;
      if (!waiting) {
        reload();
        return;
      }
      accepted = true;
      publish({ applying: true });
      clearTimeout(timer);
      timer = setTimeout(failure, 10000);
      try {
        waiting.postMessage({ type: "SKIP_WAITING" });
      } catch {
        accepted = false;
        failure();
      }
    },
    dispose() {
      closed = true;
      attempt++;
      clearTimeout(timer);
      observation.abort();
      lifetime.abort();
      listeners.clear();
    },
  });
}
export type PwaSession = ReturnType<typeof createPwaSession>;
