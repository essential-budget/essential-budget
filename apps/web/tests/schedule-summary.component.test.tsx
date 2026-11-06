import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { initialScheduleForm } from "@essential-budget/platform";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { ScheduleSummary } from "../src/ScheduleSummary.js";

const initial = initialScheduleForm(
  null,
  "2024-01-01",
  "USD",
  "en-US",
  "draft",
);
async function session(language: "en" | "es") {
  return createLocaleSession({
    store: {
      read: () => ({
        language,
        formatLocale: language === "en" ? "en-US" : "es-ES",
        theme: "light",
      }),
      write: vi.fn(),
    },
    browserLanguage: language,
    timeZone: "UTC",
    development: false,
    reportMissing: vi.fn(),
  });
}
it("renders retained recurrence names, ordinal days and finite versus annual event counts", async () => {
  const locale = await session("en");
  try {
    for (const [kind, every, frequency] of [
      ["weekly", 1, "Weekly"],
      ["weekly", 2, "Bi-weekly"],
      ["weekly", 3, "Every 3 weeks"],
      ["monthly", 1, "Monthly"],
      ["monthly", 3, "Quarterly"],
      ["monthly", 6, "Semi-annually"],
      ["monthly", 12, "Annually"],
      ["monthly", 2, "Every 2 months"],
    ] as const) {
      const draft = {
        ...initial,
        amountText: "1.25",
        kind,
        startDate: "2024-01-01",
        intervalText: String(every),
        weekdays: [2],
        monthDays: [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31, 32],
      };
      const view = render(
        <LocaleProvider session={locale}>
          <ScheduleSummary
            draft={draft}
            currency="USD"
            locale="en-US"
            spansPeriod={false}
            number={1}
          />
        </LocaleProvider>,
      );
      expect(view.container).toHaveTextContent(frequency);
      expect(view.container).toHaveTextContent(
        kind === "weekly"
          ? "on Mon"
          : "on 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st, 22nd, 23rd, 31st, Last",
      );
      expect(view.container).toHaveTextContent("starting Jan 1, 2024");
      expect(view.container).toHaveTextContent("/year)");
      view.unmount();
    }
    for (const [endDate, events] of [
      ["2024-01-02", "1 event"],
      ["2024-01-09", "2 events"],
    ]) {
      const draft = {
        ...initial,
        kind: "weekly" as const,
        startDate: "2024-01-01",
        weekdays: [2],
        endDate: endDate!,
      };
      const view = render(
        <LocaleProvider session={locale}>
          <ScheduleSummary
            draft={draft}
            currency="USD"
            locale="en-US"
            spansPeriod={false}
            number={1}
          />
        </LocaleProvider>,
      );
      expect(view.container).toHaveTextContent(`(${events})`);
      expect(view.container).not.toHaveTextContent("/year");
      view.unmount();
    }
  } finally {
    locale.dispose();
  }
});
it("renders Spanish currency, dates, ordinals and fallback labels without missing translation keys", async () => {
  const locale = await session("es");
  try {
    const draft = {
      ...initial,
      amountText: "1,25",
      kind: "monthly" as const,
      startDate: "2024-01-01",
      intervalText: "2",
      monthDays: [1, 32],
    };
    const view = render(
      <LocaleProvider session={locale}>
        <ScheduleSummary
          draft={draft}
          currency="USD"
          locale="es-ES"
          spansPeriod={false}
          number={3}
        />
      </LocaleProvider>,
    );
    expect(view.container).toHaveTextContent(
      "1,25 US$ Cada 2 meses los 1.º, Último desde el 1 ene 2024 (12/año)",
    );
    view.rerender(
      <LocaleProvider session={locale}>
        <ScheduleSummary
          draft={{ ...draft, monthDays: [] }}
          currency="USD"
          locale="es-ES"
          spansPeriod={false}
          number={3}
        />
      </LocaleProvider>,
    );
    expect(view.container).toHaveTextContent("Programación 3");
    view.rerender(
      <LocaleProvider session={locale}>
        <ScheduleSummary
          draft={{ ...initial, amountText: "1,25", endDate: "2024-01-02" }}
          currency="USD"
          locale="es-ES"
          spansPeriod
          number={1}
        />
      </LocaleProvider>,
    );
    expect(view.container).toHaveTextContent(
      "1,25 US$ del 1 ene 2024 al 2 ene 2024",
    );
    view.unmount();
  } finally {
    locale.dispose();
  }
});
