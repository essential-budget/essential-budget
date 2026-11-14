import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createElement, forwardRef, type ComponentProps } from "react";
import type * as Ionic from "@ionic/react";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";
import { DatePicker } from "../src/components/DatePicker.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import {
  createLocaleSession,
  type LocaleSession,
} from "../src/localization.js";

vi.mock("@ionic/react", async (original) => ({
  ...(await original<typeof Ionic>()),
  IonDatetime: forwardRef<
    HTMLIonDatetimeElement,
    ComponentProps<typeof Ionic.IonDatetime>
  >((props, ref) =>
    createElement("synthetic-datetime", {
      ref,
      "data-min": props.min,
      "data-max": props.max,
      "data-value": props.value,
    }),
  ),
  IonDatetimeButton: forwardRef<
    HTMLIonDatetimeButtonElement,
    ComponentProps<typeof Ionic.IonDatetimeButton>
  >((props, ref) =>
    createElement("synthetic-datetime-button", { ref }, props.children),
  ),
}));
vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: ({
    children,
  }: ComponentProps<typeof StandardModalLayout>) => children,
}));
afterEach(() => vi.useRealTimers());
it("updates mounted calendar bounds across a timezone and midnight while preserving the entered date", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-01T00:30:00Z"));
  const session = await createLocaleSession({
    store: { read: () => undefined, write: vi.fn() },
    browserLanguage: "en",
    timeZone: "UTC",
    development: false,
    reportMissing: vi.fn(),
  });
  const change = vi.fn();
  const view = (locale: LocaleSession) => (
    <LocaleProvider session={locale}>
      <DatePicker value="2026-01-15" label="Synthetic date" onChange={change} />
    </LocaleProvider>
  );
  const rendered = render(view(session));
  const calendar = rendered.container.querySelector("synthetic-datetime")!;
  try {
    expect(calendar).toHaveAttribute("data-min", "2021-01-01");
    expect(calendar).toHaveAttribute("data-max", "2031-01-01");
    rendered.rerender(
      view(Object.freeze({ ...session, timeZone: "America/New_York" })),
    );
    expect(calendar).toHaveAttribute("data-min", "2020-01-01");
    expect(calendar).toHaveAttribute("data-max", "2030-12-31");
    act(() => {
      vi.setSystemTime(new Date("2026-01-01T05:01:00Z"));
      fireEvent(document, new Event("visibilitychange"));
    });
    expect(calendar).toHaveAttribute("data-min", "2021-01-01");
    expect(calendar).toHaveAttribute("data-max", "2031-01-01");
    expect(calendar).toHaveAttribute("data-value", "2026-01-15");
    expect(change).not.toHaveBeenCalled();
  } finally {
    rendered.unmount();
    session.dispose();
  }
});
