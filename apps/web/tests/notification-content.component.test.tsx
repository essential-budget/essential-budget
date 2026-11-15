import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { NotificationInboxItem } from "@essential-budget/platform";
import { NotificationContent } from "../src/NotificationContent.js";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import {
  notificationActor as actor,
  notificationId as id,
  notificationItem,
  notificationStamp,
} from "./notification-fixture.js";

const sessions: Awaited<ReturnType<typeof createLocaleSession>>[] = [];
async function setup(language: "en" | "es" = "en") {
  const missing = vi.fn(),
    session = await createLocaleSession({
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
      development: true,
      reportMissing: missing,
    });
  sessions.push(session);
  return {
    missing,
    render(row: NotificationInboxItem, compact = false) {
      return render(
        <LocaleProvider session={session}>
          <NotificationContent notification={row} compact={compact} />
        </LocaleProvider>,
      );
    },
    element(row: NotificationInboxItem, compact = false) {
      return (
        <LocaleProvider session={session}>
          <NotificationContent notification={row} compact={compact} />
        </LocaleProvider>
      );
    },
  };
}
afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
});
const budget = { version: 1 as const, budgetName: "Synthetic budget", actor };
const connection = {
  kind: "historical-bank-connection" as const,
  id: id(9),
  institutionName: "Synthetic institution",
};
const notices: {
  content: NotificationInboxItem["content"];
  en: string;
  es: string;
  detail: string;
}[] = [
  {
    content: {
      kind: "budget-invite",
      parameters: { ...budget, permission: "edit" },
    },
    en: "Budget invitation",
    es: "Invitación a un presupuesto",
    detail: "Synthetic sender",
  },
  {
    content: {
      kind: "instance-invite",
      parameters: {
        version: 1,
        instanceName: "Synthetic group",
        actor,
        role: "administrator",
      },
    },
    en: "Group invitation",
    es: "Invitación a un grupo",
    detail: "Synthetic group",
  },
  {
    content: { kind: "budget-updated", parameters: budget },
    en: "Budget updated",
    es: "Presupuesto actualizado",
    detail: "Synthetic budget",
  },
  {
    content: {
      kind: "access-changed",
      parameters: {
        ...budget,
        previousPermission: "view",
        newPermission: "owner",
      },
    },
    en: "Access changed",
    es: "Acceso modificado",
    detail: "Synthetic budget",
  },
  {
    content: { kind: "access-revoked", parameters: budget },
    en: "Access removed",
    es: "Acceso eliminado",
    detail: "Synthetic sender",
  },
  {
    content: { kind: "budget-deleted", parameters: budget },
    en: "Budget deleted",
    es: "Presupuesto eliminado",
    detail: "Synthetic budget",
  },
  {
    content: { kind: "user-left", parameters: budget },
    en: "Member left budget",
    es: "Un miembro dejó el presupuesto",
    detail: "Synthetic sender",
  },
  {
    content: {
      kind: "owner-demoted",
      parameters: { ...budget, newPermission: "view" },
    },
    en: "Owner access ended",
    es: "Terminó el acceso de propietario",
    detail: "Synthetic sender",
  },
  {
    content: {
      kind: "bank-reauth-required",
      parameters: { version: 1, connection, reason: "login-required" },
    },
    en: "Bank connection needs attention",
    es: "La conexión bancaria requiere atención",
    detail: "Synthetic institution",
  },
  {
    content: {
      kind: "bank-connection-restored",
      parameters: { version: 1, connection },
    },
    en: "Bank connection restored",
    es: "Conexión bancaria restablecida",
    detail: "Synthetic institution",
  },
  {
    content: {
      kind: "receipt-price-low",
      parameters: {
        version: 1,
        productKey: "synthetic-product",
        productName: "Synthetic product",
        amount: 12345,
        currency: "USD",
        store: "Synthetic store",
        budgetName: "Synthetic budget",
      },
    },
    en: "Lower receipt price",
    es: "Precio más bajo en un recibo",
    detail: "Synthetic product",
  },
  {
    content: {
      kind: "receipt-recap-annual",
      parameters: {
        version: 1,
        year: 2025,
        receiptsScanned: 0,
        budgetName: "Synthetic budget",
      },
    },
    en: "Annual receipt recap",
    es: "Resumen anual de recibos",
    detail: "2025",
  },
  {
    content: {
      kind: "account-removal-notice",
      parameters: { version: 1, graceDays: 30 },
    },
    en: "Account removal notice",
    es: "Aviso de eliminación de cuenta",
    detail: "30",
  },
  {
    content: {
      kind: "bill-due-digest",
      parameters: {
        version: 1,
        digestDate: "2026-11-15",
        leadDays: 7,
        bills: [],
        totals: [],
      },
    },
    en: "Bills due",
    es: "Facturas por vencer",
    detail: "2026",
  },
  {
    content: { kind: "system", parameters: { version: 1 } },
    en: "Announcement",
    es: "Anuncio",
    detail: "2026",
  },
];
for (const language of ["en", "es"] as const)
  it.each(notices)(
    `${language} renders $content.kind as translated history without granting an action`,
    async ({ content, en, es, detail }) => {
      const f = await setup(language),
        view = f.render(notificationItem(content));
      expect(
        screen.getByRole("heading", {
          name: language === "en" ? en : es,
          level: 2,
        }),
      ).toBeVisible();
      expect(view.container).toHaveTextContent(detail);
      expect(f.missing).not.toHaveBeenCalled();
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      expect(view.container.querySelector("time")).toHaveAttribute(
        "datetime",
        notificationStamp,
      );
    },
  );
it("renders retained system text literally and uses translated fallback for absent or blank text", async () => {
  const f = await setup(),
    row = notificationItem({
      kind: "system",
      parameters: {
        version: 1,
        title: '<img src=x onerror="private()">',
        message: "<script>private()</script>\nSecond line",
      },
    }),
    view = f.render(row);
  expect(view.container).toHaveTextContent("<script>private()</script>");
  expect(view.container.querySelector("img,script")).toBeNull();
  expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
    '<img src=x onerror="private()">',
  );
  view.rerender(
    f.element(
      notificationItem({
        kind: "system",
        parameters: { version: 1, title: " ", message: "" },
      }),
    ),
  );
  expect(screen.getByRole("heading", { name: "Announcement" })).toBeVisible();
  expect(view.container).toHaveTextContent("You have a new notification.");
});
it.each(["permission-revoked", "connection-ended"] as const)(
  "explains the retained %s bank reason without linking to historical data",
  async (reason) => {
    const f = await setup(),
      view = f.render(
        notificationItem({
          kind: "bank-reauth-required",
          parameters: { version: 1, connection, reason },
        }),
      );
    expect(view.container).toHaveTextContent(
      reason === "permission-revoked"
        ? "Permission for Synthetic institution was revoked."
        : "The connection to Synthetic institution ended.",
    );
    expect(screen.queryByRole("link")).toBeNull();
  },
);
it("distinguishes missing optional history from an explicit zero receipt count", async () => {
  const f = await setup(),
    view = f.render(
      notificationItem({
        kind: "owner-demoted",
        parameters: {
          version: 1,
          budgetName: "Synthetic budget",
          newPermission: "edit",
        },
      }),
    );
  expect(view.container).not.toHaveTextContent("Changed by");
  view.rerender(
    f.element(
      notificationItem({
        kind: "receipt-recap-annual",
        parameters: { version: 1, year: 2025 },
      }),
    ),
  );
  expect(view.container).not.toHaveTextContent("receipts scanned");
  view.rerender(
    f.element(
      notificationItem({
        kind: "receipt-recap-annual",
        parameters: { version: 1, year: 2025, receiptsScanned: 0 },
      }),
    ),
  );
  expect(view.container).toHaveTextContent("0 receipts scanned.");
});
it.each([
  ["accepted", "Accepted"],
  ["declined", "Declined"],
  ["declined_blocked", "Declined and inviter blocked"],
  [null, "Responded"],
] as const)(
  "presents the historical %s response without an acceptance control",
  async (response, label) => {
    const f = await setup(),
      row = notificationItem({
        kind: "budget-invite",
        parameters: { ...budget, permission: "view" },
      }),
      view = f.render({ ...row, response, actionedAt: notificationStamp });
    expect(view.container).toHaveTextContent(label);
    expect(screen.queryByRole("button")).toBeNull();
  },
);
const digest: NotificationInboxItem["content"] = {
  kind: "bill-due-digest",
  parameters: {
    version: 1,
    digestDate: "2026-11-15",
    leadDays: 1,
    bills: [
      {
        budget: {
          kind: "historical-budget",
          id: id(20),
          name: "Synthetic USD budget",
        },
        flow: { kind: "historical-flow", id: id(21), name: "Synthetic rent" },
        currency: "USD",
        amount: 12345,
        dueDate: "2026-11-16",
      },
      {
        budget: { kind: "budget", id: id(30), name: "Synthetic JPY budget" },
        flow: { kind: "flow", id: id(31), name: "Synthetic utility" },
        currency: "JPY",
        amount: 123,
        dueDate: "2026-11-16",
      },
    ],
    totals: [
      { currency: "JPY", amount: 123 },
      { currency: "USD", amount: 12345 },
    ],
  },
};
it("shows currency-separated bill details and exact minor-unit amounts in the wide layout", async () => {
  const f = await setup(),
    view = f.render(notificationItem(digest));
  expect(view.container).toHaveTextContent(
    "Synthetic USD budget: Synthetic rent",
  );
  expect(view.container).toHaveTextContent("$123.45");
  expect(view.container).toHaveTextContent("¥123");
  expect(view.container).toHaveTextContent("Totals by currency");
  expect(view.container).toHaveTextContent("Due Nov 16, 2026");
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});
it("expands compact bill detail accessibly and resets expansion when the selected notification changes", async () => {
  const f = await setup("es"),
    row = notificationItem(digest),
    view = f.render(row, true);
  expect(view.container).not.toHaveTextContent("Synthetic rent");
  const open = screen.getByText("Mostrar facturas");
  expect(open).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(open);
  expect(screen.getByText("Ocultar facturas")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  expect(view.container).toHaveTextContent("123,45 US$");
  expect(view.container).toHaveTextContent("Vence el 16 nov 2026");
  view.rerender(f.element({ ...row, id: id(502) }, true));
  expect(view.container).not.toHaveTextContent("Synthetic rent");
  expect(screen.getByText("Mostrar facturas")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  expect(f.missing).not.toHaveBeenCalled();
});

for (const language of ["en", "es"] as const)
  it(`${language} shows the empty compact digest without an unreachable disclosure`, async () => {
    const f = await setup(language);
    const view = f.render(
      notificationItem({
        kind: "bill-due-digest",
        parameters: {
          version: 1,
          digestDate: "2026-11-15",
          leadDays: 7,
          bills: [],
          totals: [],
        },
      }),
      true,
    );
    expect(view.container).toHaveTextContent(
      language === "en"
        ? "No bills in this notice."
        : "Este aviso no incluye facturas.",
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(f.missing).not.toHaveBeenCalled();
  });
