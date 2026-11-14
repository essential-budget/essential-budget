import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type * as Ionic from "@ionic/react";
import { occurrenceMutationResultSchema } from "@essential-budget/platform";
import { categoryData } from "./report-category-fixture.js";
const budgetId = categoryData().budgetId;
type Receipt = ReturnType<typeof occurrenceMutationResultSchema.parse>;
import { BalanceChangeToast } from "../src/BalanceChangeToast.js";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";

vi.mock("@ionic/react", () => ({
  IonToast: ({
    message,
    color,
    duration,
    position,
    onDidDismiss,
  }: ComponentProps<typeof Ionic.IonToast>) => (
    <div
      role="status"
      data-color={color}
      data-duration={duration}
      data-position={position}
    >
      {String(message)}
      <button
        onClick={() =>
          (() => {
            const toast = document.createElement("ion-toast");
            if (onDidDismiss)
              toast.addEventListener("ionToastDidDismiss", onDidDismiss, {
                once: true,
              });
            toast.dispatchEvent(
              new CustomEvent("ionToastDidDismiss", {
                detail: { role: "cancel" },
              }),
            );
          })()
        }
      >
        Dismiss
      </button>
    </div>
  ),
}));
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanup();
  cleanups.splice(0).forEach((close) => close());
  vi.useRealTimers();
});
function source() {
  const listeners = new Set<() => void>();
  const commits = new Set<(receipt: Receipt) => void>();
  let allowed = true;
  const store = {
    getSnapshot: () => ({
      budgetId,
      permission: allowed ? ("owner" as const) : null,
      closed: false,
      scopeRevision: 4,
    }),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeCommitted(listener: (receipt: Receipt) => void) {
      commits.add(listener);
      return () => {
        commits.delete(listener);
      };
    },
  };
  return {
    store,
    commits,
    deny() {
      allowed = false;
      for (const listener of listeners) listener();
    },
    emit(version = 2, before = 1000, after = 975, name = "Synthetic checking") {
      const data = categoryData();
      const flow = data.flows[1]!;
      const receipt = occurrenceMutationResultSchema.parse({
        requestId: flow.id,
        scopeRevision: 5,
        deleted: [],
        entities: [
          { kind: "flow", entity: { ...flow, version: 2 } },
          {
            kind: "occurrence-change",
            entity: {
              id: "00000000-0000-4000-8000-000000009999",
              budgetId,
              flowId: flow.id,
              scheduleId: flow.schedules[0]!.id,
              position: 1,
              createdAt: flow.createdAt,
              updatedAt: flow.updatedAt,
              version: 2,
            },
          },
          {
            kind: "account",
            entity: { ...data.accounts[0]!, version, balance: after, name },
            balanceBefore: before,
          },
        ],
      });
      for (const listener of commits) listener(receipt);
    },
  };
}
async function setup(language: "en" | "es" = "en") {
  const session = await createLocaleSession({
    store: { read: () => undefined, write: () => {} },
    browserLanguage: language,
    timeZone: "UTC",
    development: false,
    reportMissing: vi.fn(),
  });
  cleanups.push(session.dispose);
  vi.useFakeTimers();
  const f = source();
  const view = render(
    <LocaleProvider session={session}>
      <BalanceChangeToast source={f.store} budgetId={budgetId} currency="USD" />
    </LocaleProvider>,
  );
  return { ...f, ...view, session };
}
it("renders a settled confirmed burst with the retained placement, duration and neutral color", async () => {
  const f = await setup();
  act(() => {
    f.emit();
    vi.advanceTimersByTime(200);
    f.emit(3, 975, 900);
    vi.advanceTimersByTime(499);
  });
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1));
  const notice = screen.getByRole("status");
  expect(notice).toHaveTextContent("Synthetic checking: $10.00 to $9.00");
  expect(notice).toHaveAttribute("data-duration", "4000");
  expect(notice).toHaveAttribute("data-color", "medium");
  expect(notice).toHaveAttribute("data-position", "top");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  act(() => {
    f.emit();
    vi.advanceTimersByTime(500);
  });
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});
it("translates currency boundaries and renders account names as text", async () => {
  const f = await setup("es");
  act(() => {
    f.emit(2, 1000, 975, "<b>Cuenta</b>");
    vi.advanceTimersByTime(500);
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "<b>Cuenta</b>: de 10,00 US$ a 9,75 US$",
  );
  expect(f.container.querySelector("b")).toBeNull();
});
it("replaces an earlier notice with a fresh confirmed burst and clears it on permission loss", async () => {
  const f = await setup();
  act(() => {
    f.emit();
    vi.advanceTimersByTime(500);
  });
  const previous = screen.getByRole("status");
  act(() => {
    f.emit(3, 975, 950);
    vi.advanceTimersByTime(500);
  });
  expect(previous).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("$9.75 to $9.50");
  act(f.deny);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(f.commits.size).toBe(0);
});
it("cancels queued feedback when its owner changes and when the component unmounts", async () => {
  const f = await setup();
  act(() => f.emit());
  const next = source();
  f.rerender(
    <LocaleProvider session={f.session}>
      <BalanceChangeToast
        source={next.store}
        budgetId={budgetId}
        currency="JPY"
      />
    </LocaleProvider>,
  );
  act(() => vi.advanceTimersByTime(500));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(f.commits.size).toBe(0);
  act(() => {
    next.emit(2, 1000, 975);
    vi.advanceTimersByTime(500);
  });
  expect(screen.getByRole("status")).toHaveTextContent("¥1,000 to ¥975");
  f.unmount();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(next.commits.size).toBe(0);
});

it("keeps settling and visible balance feedback through timezone-only locale views", async () => {
  const f = await setup();
  act(() => {
    f.emit();
    vi.advanceTimersByTime(200);
  });
  f.rerender(
    <LocaleProvider
      session={Object.freeze({ ...f.session, timeZone: "Asia/Tokyo" })}
    >
      <BalanceChangeToast source={f.store} budgetId={budgetId} currency="USD" />
    </LocaleProvider>,
  );
  act(() => vi.advanceTimersByTime(300));
  const notice = screen.getByRole("status");
  expect(notice).toHaveTextContent("Synthetic checking: $10.00 to $9.75");
  f.rerender(
    <LocaleProvider
      session={Object.freeze({ ...f.session, timeZone: "Europe/Paris" })}
    >
      <BalanceChangeToast source={f.store} budgetId={budgetId} currency="USD" />
    </LocaleProvider>,
  );
  expect(screen.getByRole("status")).toBe(notice);
  f.unmount();
  expect(f.commits.size).toBe(0);
});
