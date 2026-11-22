import type { Page } from "@playwright/test";

/** Fix the wall clock while preserving native Date subclass construction and real timers. */
export async function fixedCalendarClock(page: Page, instant: Date) {
  const timestamp = instant.getTime();
  if (!Number.isFinite(timestamp))
    throw new Error("A finite fixture clock is required");
  await page.addInitScript((value) => {
    const NativeDate = Date;
    const now = () => value;
    globalThis.Date = new Proxy(NativeDate, {
      construct(target, args, newTarget) {
        return Reflect.construct(
          target,
          args.length ? args : [value],
          newTarget,
        );
      },
      apply() {
        return new NativeDate(value).toString();
      },
      get(target, property, receiver) {
        return property === "now"
          ? now
          : Reflect.get(target, property, receiver);
      },
    });
  }, timestamp);
}
