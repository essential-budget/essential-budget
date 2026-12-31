import { afterEach, expect, it, vi } from "vitest";
import { createPwaSession } from "../src/pwa-session.js";
class Worker extends EventTarget {
  state: ServiceWorkerState = "installing";
  postMessage = vi.fn<(value: unknown) => void>();
}
class Registration extends EventTarget {
  waiting: Worker | null = null;
  installing: Worker | null = null;
  active: Worker | null = null;
}
class Workers extends EventTarget {
  controller: Worker | null = null;
  register =
    vi.fn<
      (url: string, options: RegistrationOptions) => Promise<Registration>
    >();
}
const base = new URL("https://example.test/");
afterEach(() => vi.useRealTimers());
async function settled() {
  await Promise.resolve();
  await Promise.resolve();
}
it("installs without a false update, then reloads only after explicit acceptance", async () => {
  const workers = new Workers(),
    registration = new Registration(),
    first = new Worker(),
    next = new Worker(),
    reload = vi.fn();
  registration.installing = first;
  workers.register.mockResolvedValue(registration);
  const session = createPwaSession({ workers, base, reload });
  try {
    await settled();
    expect(session.read().phase).toBe("starting");
    expect(workers.register).toHaveBeenCalledWith(
      "https://example.test/sw.js",
      { scope: base.href, updateViaCache: "none" },
    );
    // Browsers report the first worker as waiting before they activate it.
    first.state = "installed";
    registration.installing = null;
    registration.waiting = first;
    first.dispatchEvent(new Event("statechange"));
    expect(session.read()).toMatchObject({ phase: "starting", update: false });
    first.state = "activated";
    registration.waiting = null;
    registration.active = first;
    first.dispatchEvent(new Event("statechange"));
    workers.controller = first;
    workers.dispatchEvent(new Event("controllerchange"));
    expect(session.read()).toMatchObject({ phase: "ready", update: false });
    next.state = "installed";
    registration.waiting = next;
    registration.installing = next;
    registration.dispatchEvent(new Event("updatefound"));
    expect(session.read().update).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    session.dismiss();
    expect(session.read().dismissed).toBe(true);
    session.apply();
    session.apply();
    expect(next.postMessage).toHaveBeenCalledExactlyOnceWith({
      type: "SKIP_WAITING",
    });
    expect(reload).not.toHaveBeenCalled();
    workers.controller = next;
    workers.dispatchEvent(new Event("controllerchange"));
    expect(reload).toHaveBeenCalledOnce();
  } finally {
    session.dispose();
  }
});
it("requires acceptance when another tab activates an update and ignores duplicate controller events", async () => {
  const workers = new Workers(),
    registration = new Registration(),
    first = new Worker(),
    next = new Worker(),
    reload = vi.fn();
  first.state = "activated";
  registration.active = first;
  workers.controller = first;
  workers.register.mockResolvedValue(registration);
  const session = createPwaSession({ workers, base, reload });
  try {
    await settled();
    workers.dispatchEvent(new Event("controllerchange"));
    expect(session.read().update).toBe(false);
    workers.controller = next;
    workers.dispatchEvent(new Event("controllerchange"));
    expect(session.read().update).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    registration.dispatchEvent(new Event("updatefound"));
    expect(session.read().update).toBe(true);
    session.apply();
    expect(reload).toHaveBeenCalledOnce();
  } finally {
    session.dispose();
  }
});
it("bounds registration, retries explicitly and ignores late prior registration and disposal", async () => {
  vi.useFakeTimers();
  const workers = new Workers(),
    stale = new Registration(),
    current = new Registration(),
    active = new Worker();
  active.state = "activated";
  current.active = active;
  let resolve!: (value: Registration) => void;
  workers.register
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValueOnce(current);
  const session = createPwaSession({ workers, base, reload: vi.fn() });
  const observed = vi.fn(),
    unsubscribe = session.subscribe(observed);
  await vi.advanceTimersByTimeAsync(10000);
  expect(session.read().phase).toBe("failed");
  await session.retry();
  expect(session.read()).toMatchObject({ phase: "ready", update: false });
  stale.waiting = new Worker();
  resolve(stale);
  await settled();
  expect(session.read().update).toBe(false);
  unsubscribe();
  session.dispose();
  const snapshot = session.read();
  current.waiting = new Worker();
  current.dispatchEvent(new Event("updatefound"));
  workers.controller = new Worker();
  workers.dispatchEvent(new Event("controllerchange"));
  await session.retry();
  session.apply();
  session.dismiss();
  expect(session.read()).toBe(snapshot);
  expect(vi.getTimerCount()).toBe(0);
});
it("reports unavailable setup, native rejection and failed update acknowledgment without silent reload", async () => {
  vi.useFakeTimers();
  const unsupported = createPwaSession({
    workers: undefined,
    base,
    reload: vi.fn(),
  });
  expect(unsupported.read().phase).toBe("unsupported");
  unsupported.dispose();
  const workers = new Workers(),
    registration = new Registration(),
    next = new Worker(),
    reload = vi.fn();
  workers.register.mockRejectedValueOnce(
    new Error("private native diagnostic"),
  );
  const session = createPwaSession({ workers, base, reload });
  try {
    await settled();
    expect(session.read()).toEqual({
      phase: "failed",
      update: false,
      applying: false,
      dismissed: false,
    });
    registration.active = new Worker();
    registration.waiting = next;
    workers.register.mockResolvedValue(registration);
    await session.retry();
    session.apply();
    await vi.advanceTimersByTimeAsync(10000);
    expect(session.read().phase).toBe("failed");
    expect(reload).not.toHaveBeenCalled();
    await session.retry();
    next.postMessage.mockImplementation(() => {
      throw new Error("native failure");
    });
    session.apply();
    expect(session.read().phase).toBe("failed");
    expect(reload).not.toHaveBeenCalled();
  } finally {
    session.dispose();
  }
});
