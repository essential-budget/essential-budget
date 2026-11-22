import { afterEach, expect, it, vi } from "vitest";
import { archiveDeliveryUrl } from "@essential-budget/core/archive-delivery";
import { platformError } from "@essential-budget/core/errors";
import {
  createBrowserArchiveDelivery,
  type ArchiveDeliveryWorkers,
} from "../src/browser-archive-delivery.js";
import type { ArchiveDeliveryPort } from "../src/archive-delivery-ports.js";

const base = "https://example.test/app/";
const offer = { id: "00000000-0000-4000-8000-000000000001", bytes: 15 };
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  vi.useRealTimers();
});
function setup() {
  const events = new EventTarget(),
    owner = new AbortController();
  const channels: InstanceType<typeof MessageChannel>[] = [];
  const channel = () => {
    const value = new MessageChannel();
    channels.push(value);
    return value;
  };
  const producer = channel();
  const worker = {
    state: "activated",
    scriptURL: base + "sw.js",
    postMessage: vi.fn((_value: unknown, ports: readonly object[]) => {
      (ports[1] as ArchiveDeliveryPort).postMessage({
        id: offer.id,
        state: "registered",
        url: archiveDeliveryUrl(base, offer.id),
      });
    }),
  };
  const registration = { scope: base, active: worker };
  const workers: ArchiveDeliveryWorkers = {
    controller: worker,
    getRegistration: vi.fn(async () => registration),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  const delivery = createBrowserArchiveDelivery({
    base,
    workers,
    createChannel: channel,
  });
  const close = vi.spyOn(producer.port2, "close");
  closers.push(() => {
    owner.abort();
    for (const value of channels) {
      value.port1.close();
      value.port2.close();
    }
  });
  return {
    workers,
    worker,
    registration,
    delivery,
    owner,
    producer,
    close,
    events,
  };
}
it.each([undefined, "backup", "report"] as const)(
  "registers a strict %s offer only with the current activated app worker",
  async (kind) => {
    const s = setup();
    const value = { ...offer, ...(kind === undefined ? {} : { kind }) };
    expect(
      await s.delivery.register(value, s.producer.port2, s.owner.signal),
    ).toBe(archiveDeliveryUrl(base, offer.id));
    expect(s.worker.postMessage).toHaveBeenCalledWith(
      { ...value, operation: "archive-download" },
      [s.producer.port2, expect.anything()],
    );
    expect(s.close).not.toHaveBeenCalled();
  },
);
it("rejects absent, foreign or changed controllers without handing them a port", async () => {
  for (const mode of [
    "missing",
    "scope",
    "script",
    "state",
    "active",
    "changed",
  ] as const) {
    const s = setup();
    if (mode === "missing") Object.assign(s.workers, { controller: null });
    if (mode === "scope") s.registration.scope = "https://example.test/";
    if (mode === "script") s.worker.scriptURL += "?foreign";
    if (mode === "state") s.worker.state = "installing";
    if (mode === "active") s.registration.active = { ...s.worker };
    if (mode === "changed")
      vi.mocked(s.workers.getRegistration).mockImplementation(async () => {
        s.events.dispatchEvent(new Event("controllerchange"));
        return s.registration;
      });
    await expect(
      s.delivery.register(offer, s.producer.port2, s.owner.signal),
    ).rejects.toBeDefined();
    expect(s.worker.postMessage).not.toHaveBeenCalled();
    expect(s.close).toHaveBeenCalledOnce();
  }
});
it("refuses forged URLs, IDs, extra fields and transferred ports while preserving typed service errors", async () => {
  for (const reply of [
    { id: offer.id, state: "registered", url: "https://other.test/private" },
    {
      id: "00000000-0000-4000-8000-000000000002",
      state: "registered",
      url: archiveDeliveryUrl(base, offer.id),
    },
    {
      id: offer.id,
      state: "registered",
      url: archiveDeliveryUrl(base, offer.id),
      secret: true,
    },
    { id: offer.id, state: "failed", error: platformError("retry_later") },
  ]) {
    const s = setup();
    s.worker.postMessage.mockImplementation((_value, ports) =>
      (ports[1] as ArchiveDeliveryPort).postMessage(reply),
    );
    await expect(
      s.delivery.register(offer, s.producer.port2, s.owner.signal),
    ).rejects.toMatchObject({
      code: reply.state === "failed" ? "retry_later" : "invalid_input",
    });
    expect(s.close).toHaveBeenCalledOnce();
  }
  const s = setup(),
    extra = new MessageChannel();
  s.worker.postMessage.mockImplementation((_value, ports) =>
    (ports[1] as ArchiveDeliveryPort).postMessage(
      {
        id: offer.id,
        state: "registered",
        url: archiveDeliveryUrl(base, offer.id),
      },
      [extra.port2],
    ),
  );
  await expect(
    s.delivery.register(offer, s.producer.port2, s.owner.signal),
  ).rejects.toMatchObject({ code: "recovery_invalid" });
  extra.port1.close();
  extra.port2.close();
});
it("bounds both registration lookup and acknowledgment; cancellation releases ports and timers", async () => {
  vi.useFakeTimers();
  for (const mode of [
    "lookup",
    "ack",
    "abort",
    "before",
    "change",
    "throw",
  ] as const) {
    const s = setup();
    if (mode === "lookup")
      vi.mocked(s.workers.getRegistration).mockImplementation(
        () => new Promise(() => {}),
      );
    else
      s.worker.postMessage.mockImplementation(() => {
        if (mode === "throw") throw platformError("recovery_failed");
      });
    if (mode === "before") s.owner.abort();
    const pending = s.delivery.register(
      offer,
      s.producer.port2,
      s.owner.signal,
    );
    const outcome = expect(pending).rejects.toMatchObject({
      code:
        mode === "abort" || mode === "before"
          ? "cancelled"
          : mode === "throw"
            ? "recovery_failed"
            : "retry_later",
    });
    await vi.advanceTimersByTimeAsync(0);
    if (mode === "abort") s.owner.abort();
    if (mode === "change")
      s.events.dispatchEvent(new Event("controllerchange"));
    await vi.advanceTimersByTimeAsync(10000);
    await outcome;
    expect(s.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  }
});
it("rechecks ownership after acknowledgment and rejects malformed offers before posting", async () => {
  const s = setup();
  s.worker.postMessage.mockImplementation((_value, ports) => {
    s.worker.state = "redundant";
    (ports[1] as ArchiveDeliveryPort).postMessage({
      id: offer.id,
      state: "registered",
      url: archiveDeliveryUrl(base, offer.id),
    });
  });
  await expect(
    s.delivery.register(offer, s.producer.port2, s.owner.signal),
  ).rejects.toMatchObject({ code: "invalid_input" });
  const malformed = setup();
  await expect(
    malformed.delivery.register(
      { ...offer, secret: true },
      malformed.producer.port2,
      malformed.owner.signal,
    ),
  ).rejects.toMatchObject({ code: "invalid_input" });
  expect(malformed.worker.postMessage).not.toHaveBeenCalled();
});
