import { expect, it } from "vitest";
import { createInstance } from "i18next";
import {
  commonEn,
  commonEs,
  type ScheduleTiming,
} from "@essential-budget/platform";
import { scheduleLabel, plannerHeaderLabel } from "../src/domain-labels.js";

it("binds date-only schedules and planner facts to fixed English/Spanish translations", async () => {
  const engine = createInstance();
  await engine.init({
    resources: { en: { common: commonEn }, es: { common: commonEs } },
    lng: "en",
    defaultNS: "common",
    interpolation: { escapeValue: false },
  });
  const en = engine.getFixedT("en", "common");
  const es = engine.getFixedT("es", "common");
  const common = { startingPosition: 1, endDate: null };
  const once: ScheduleTiming = {
    ...common,
    kind: "one-time",
    oneTimeDate: "2026-10-17",
  };
  expect(scheduleLabel(once, en, "en", "en-US")).toBe("Once on Oct 17, 2026");
  expect(scheduleLabel(once, es, "es", "en-US")).toBe(
    "Una vez el Oct 17, 2026",
  );
  expect(scheduleLabel(once, en, "en", "en-US", "short")).toBe(
    "Once on 10/17/26",
  );
  expect(plannerHeaderLabel("week", "2026-10-12", es, "es-ES", "long")).toBe(
    "Inicio de semana: 12 de octubre de 2026",
  );
  const weekly: ScheduleTiming = {
    ...common,
    kind: "weekly",
    startDate: "2026-10-17",
    intervalEvery: 1,
    weekdays: [1, 7],
  };
  expect(scheduleLabel(weekly, en, "en", "en-US")).toBe(
    "Every week on Monday and Sunday",
  );
  expect(
    scheduleLabel({ ...weekly, intervalEvery: 2 }, es, "es", "en-US"),
  ).toBe("Cada 2 semanas: lunes y domingo");
  const monthly: ScheduleTiming = {
    ...common,
    kind: "monthly",
    startDate: "2026-10-17",
    intervalEvery: 1,
    monthDays: [1, 32],
  };
  expect(scheduleLabel(monthly, en, "en", "en-US")).toBe(
    "Every month on 1 and last day",
  );
  expect(
    scheduleLabel({ ...monthly, intervalEvery: 2 }, es, "es", "en-US"),
  ).toBe("Cada 2 meses los días 1 y último día");
  expect(plannerHeaderLabel("week", "2026-10-12", en, "en-US")).toBe(
    "Start of Week: Oct 12, 2026",
  );
  expect(plannerHeaderLabel("pay-period", "2026-10-17", es, "es-ES")).toBe(
    "Inicio del período de pago: 17 oct 2026",
  );
  expect(plannerHeaderLabel("none", "2026-10-17", en, "en-US")).toBe(
    "All dates",
  );
  expect(() => plannerHeaderLabel("month", "invalid", en, "en-US")).toThrow();
});
