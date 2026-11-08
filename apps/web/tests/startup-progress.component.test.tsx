import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type {
  LocalStartupProgressCapability,
  LocalStartupProgress as Progress,
} from "@essential-budget/platform";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { LocalStartupProgress } from "../src/components/LocalStartupProgress.js";
import { DelayedSpinner } from "../src/components/DelayedSpinner.js";

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const connection = {
  connectionId: "00000000-0000-4000-8000-000000000001",
  generation: 1,
  mode: "local" as const,
};
async function session(language = "en") {
  return createLocaleSession({
    store: { read: () => undefined, write: () => {} },
    browserLanguage: language,
    timeZone: "UTC",
    development: false,
    reportMissing: () => {},
  });
}
afterEach(() => vi.useRealTimers());
async function advance(milliseconds = 0) {
  await act(() => vi.advanceTimersByTimeAsync(milliseconds));
}

it("ports the full-page caption while retaining the inline spinner", async () => {
  const locale = await session();
  vi.useFakeTimers();
  const view = render(
    <LocaleProvider session={locale}>
      <DelayedSpinner delay={0} />
    </LocaleProvider>,
  );
  await advance();
  expect(screen.getByRole("status")).toHaveTextContent("Loading...");
  expect(screen.getByRole("status")).not.toHaveAttribute("aria-label");
  view.rerender(
    <LocaleProvider session={locale}>
      <DelayedSpinner inline delay={0} />
    </LocaleProvider>,
  );
  expect(screen.getByRole("status", { name: "Loading…" })).toBeInTheDocument();
  expect(screen.queryByText("Loading...")).not.toBeInTheDocument();
  view.unmount();
  locale.dispose();
});

it("announces stages in Spanish, never treats completion hints as bootstrap, and stops waiting", async () => {
  const locale = await session("es");
  vi.useFakeTimers();
  const read = vi
    .fn<LocalStartupProgressCapability["read"]>()
    .mockResolvedValueOnce({ stage: "recovering" })
    .mockResolvedValue({ stage: "recovery-required" });
  const onCancel = vi.fn();
  const view = render(
    <LocaleProvider session={locale}>
      <LocalStartupProgress
        connection={connection}
        progress={{ read }}
        onCancel={onCancel}
      />
    </LocaleProvider>,
  );
  await advance();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Recuperando tu base de datos local…",
  );
  expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
  await advance(500);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Finalizando el inicio local…",
  );
  fireEvent.click(screen.getByText("Dejar de esperar"));
  expect(onCancel).toHaveBeenCalledOnce();
  expect(screen.getByRole("status")).toHaveTextContent("Dejaste de esperar");
  expect(
    screen.getByText("El inicio local puede continuar en segundo plano."),
  ).toBeInTheDocument();
  expect(read.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  await advance(60_000);
  expect(read).toHaveBeenCalledTimes(2);
  view.unmount();
  locale.dispose();
});

it("bounds repeated read failures and offers an explicit read retry without restarting bootstrap", async () => {
  const locale = await session();
  vi.useFakeTimers();
  const read = vi
    .fn<LocalStartupProgressCapability["read"]>()
    .mockRejectedValue(new Error("private native detail"));
  const view = render(
    <LocaleProvider session={locale}>
      <LocalStartupProgress
        connection={connection}
        progress={{ read }}
        onCancel={() => {}}
      />
    </LocaleProvider>,
  );
  await advance(20_000);
  expect(read).toHaveBeenCalledTimes(3);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Startup progress is unavailable",
  );
  expect(screen.queryByText("private native detail")).not.toBeInTheDocument();
  read.mockResolvedValue({ stage: "initializing" });
  fireEvent.click(screen.getByText("Try again"));
  await advance();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Setting up your local database…",
  );
  view.unmount();
  expect(read.mock.lastCall?.[1]?.signal?.aborted).toBe(true);
  locale.dispose();
});

it("discards old generation and unmounted responses without overlapping polls", async () => {
  const locale = await session();
  vi.useFakeTimers();
  const pending = deferred<Progress>();
  const read = vi
    .fn<LocalStartupProgressCapability["read"]>()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue({ stage: "preparing" });
  const progress = { read };
  const view = render(
    <LocaleProvider session={locale}>
      <LocalStartupProgress
        connection={connection}
        progress={progress}
        onCancel={() => {}}
      />
    </LocaleProvider>,
  );
  await advance(50_000);
  expect(read).toHaveBeenCalledTimes(1);
  view.rerender(
    <LocaleProvider session={locale}>
      <LocalStartupProgress
        connection={{ ...connection, generation: 2 }}
        progress={progress}
        onCancel={() => {}}
      />
    </LocaleProvider>,
  );
  await advance();
  expect(read.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await act(async () => pending.resolve({ stage: "recovering" }));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Preparing local storage…",
  );
  view.unmount();
  await advance(50_000);
  expect(read).toHaveBeenCalledTimes(2);
  locale.dispose();
});
