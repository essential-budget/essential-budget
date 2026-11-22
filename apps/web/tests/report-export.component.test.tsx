import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import {
  platformError,
  type ReportExportInput,
  type ReportExportSetup,
} from "@essential-budget/platform";
import { ReportExportDialog } from "../src/ReportExportDialog.js";

const sheet = vi.hoisted(() => {
  const close = vi.fn();
  return { close, open: vi.fn(() => close) };
});
vi.mock("../src/recovery-sheet.js", () => ({ openRecoverySheet: sheet.open }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: ({
    children,
    title,
    onClose,
  }: {
    children: ReactNode;
    title: string;
    onClose(): void;
  }) => (
    <section role="dialog" aria-label={title}>
      {children}
      <button onClick={onClose}>close</button>
    </section>
  ),
}));
vi.mock("../src/useApiRequest.js", () => ({
  useApiRequest: () => ({
    request: async (
      work: () => Promise<void>,
      options: { onError(error: ReturnType<typeof platformError>): void },
    ) => {
      try {
        await work();
      } catch {
        options.onError(platformError("invalid_input"));
      }
    },
  }),
}));
vi.mock("@ionic/react", () => ({
  IonButton: ({
    children,
    disabled,
    onClick,
    href,
    target,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onClick?(event: { preventDefault(): void }): void;
    href?: string;
    target?: string;
  }) =>
    href ? (
      <a href={href} target={target} onClick={onClick}>
        {children}
      </a>
    ) : (
      <button disabled={disabled} onClick={onClick}>
        {children}
      </button>
    ),
  IonInput: ({
    label,
    value,
    type,
    onIonInput,
  }: {
    label: string;
    value: string;
    type: string;
    onIonInput(event: { detail: { value: string } }): void;
  }) => (
    <input
      aria-label={label}
      type={type}
      value={value}
      onChange={(event) =>
        onIonInput({ detail: { value: event.target.value } })
      }
    />
  ),
  IonCheckbox: ({
    children,
    checked,
    onIonChange,
  }: {
    children: ReactNode;
    checked: boolean;
    onIonChange(event: { detail: { checked: boolean } }): void;
  }) => (
    <label>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) =>
          onIonChange({ detail: { checked: event.target.checked } })
        }
      />
      {children}
    </label>
  ),
  IonSelect: ({
    children,
    label,
    value,
    onIonChange,
  }: {
    children: ReactNode;
    label: string;
    value: string;
    onIonChange(event: { detail: { value: string } }): void;
  }) => (
    <select
      aria-label={label}
      value={value}
      onChange={(event) =>
        onIonChange({ detail: { value: event.target.value } })
      }
    >
      {children}
    </select>
  ),
  IonSelectOption: ({
    children,
    value,
  }: {
    children: ReactNode;
    value: string;
  }) => <option value={value}>{children}</option>,
  IonSpinner: () => <span role="progressbar" />,
}));
const id = "00000000-0000-4000-8000-000000000001";
function report(
  kind: "csv" | "xlsx",
  title = "Synthetic captured report",
): ReportExportInput {
  const input = {
    budgetId: id,
    scopeRevision: 1,
    table: {
      format: "essential-budget-report-table-v1" as const,
      source: "planner" as const,
      title,
      currency: "USD",
      formatLocale: "en-US",
      columns: [{ id: "amount", label: "Amount", kind: "money" as const }],
      rows: [
        {
          kind: "record" as const,
          id: "one",
          cells: [{ kind: "money" as const, value: 0 }],
        },
      ],
    },
  };
  return kind === "csv"
    ? { ...input, kind }
    : {
        ...input,
        kind,
        labels: {
          worksheet: "Planner",
          income: "Income",
          expense: "Expenses",
          difference: "Difference",
        },
      };
}
function owner() {
  type State = ReturnType<ReportExportSetup["getSnapshot"]>;
  let state: State = { phase: "input", url: null, error: null, receipt: null };
  const listeners = new Set<() => void>();
  function publish(patch: Partial<State>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }
  let finish: (() => void) | undefined;
  let enrollment: unknown, captured: unknown;
  const setup: ReportExportSetup = {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: vi.fn((value, input) => {
      enrollment = structuredClone(value);
      captured = input;
      publish({ phase: "preparing" });
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    }),
    retry: vi.fn(async () => {
      publish({ phase: "exporting" });
    }),
    beginDownload: vi.fn(() => false),
    cancel: vi.fn(() => {
      publish({ phase: "input" });
      finish?.();
    }),
    dispose: vi.fn(() => {
      publish({ phase: "closed" });
      finish?.();
    }),
  };
  const create = vi.fn(() => setup);
  return {
    setup,
    create,
    publish,
    get enrollment() {
      return enrollment;
    },
    get captured() {
      return captured;
    },
  };
}
function enroll() {
  fireEvent.change(screen.getByLabelText("reportExportPassphrase"), {
    target: { value: "synthetic report recovery phrase" },
  });
  fireEvent.change(screen.getByLabelText("reportExportConfirm"), {
    target: { value: "synthetic report recovery phrase" },
  });
  fireEvent.click(screen.getByLabelText("recoveryIndependent"));
}
beforeEach(() => vi.clearAllMocks());

it("captures the latest complete input only on Create, clears caller secrets and preserves the owner across data rerenders", async () => {
  const f = owner();
  let title = "First capture";
  const capture = vi.fn((kind: "csv" | "xlsx") => report(kind, title));
  const view = render(
    <ReportExportDialog
      create={f.create}
      capture={capture}
      canCapture={false}
      onClose={vi.fn()}
    />,
  );
  enroll();
  expect(
    screen.getByRole("button", { name: "reportExportCreate" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "recoverySheet" }));
  expect(sheet.open).toHaveBeenCalledTimes(1);
  expect(sheet.open).toHaveBeenCalledWith(
    expect.objectContaining({ help: "reportExportSheetHelp" }),
  );
  title = "Current capture";
  view.rerender(
    <ReportExportDialog
      create={f.create}
      capture={capture}
      canCapture
      onClose={vi.fn()}
    />,
  );
  expect(f.create).toHaveBeenCalledTimes(1);
  expect(capture).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("reportExportFormat"), {
    target: { value: "csv" },
  });
  fireEvent.click(screen.getByRole("button", { name: "reportExportCreate" }));
  expect(capture).toHaveBeenCalledExactlyOnceWith("csv");
  expect(f.captured).toEqual(report("csv", "Current capture"));
  expect(f.enrollment).toEqual({
    passphrase: "synthetic report recovery phrase",
    confirmation: "synthetic report recovery phrase",
    independentRecoveryConfirmed: true,
  });
  expect(vi.mocked(f.setup.start).mock.calls[0]?.[0]).toEqual({
    passphrase: "",
    confirmation: "",
    independentRecoveryConfirmed: true,
  });
  expect(sheet.close).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText("reportExportPassphrase")).toBeNull();
  await act(async () => {
    f.setup.cancel();
  });
  expect(screen.getByLabelText("reportExportPassphrase")).toHaveValue("");
  expect(screen.getByLabelText("reportExportConfirm")).toHaveValue("");
  view.unmount();
  expect(f.setup.dispose).toHaveBeenCalledTimes(1);
});
it("disposes replaced factories, clears their forms and surfaces a failed new owner", () => {
  const first = owner(),
    second = owner(),
    onClose = vi.fn();
  const view = render(
    <ReportExportDialog
      create={first.create}
      capture={report}
      canCapture
      onClose={onClose}
    />,
  );
  enroll();
  fireEvent.click(screen.getByRole("button", { name: "recoverySheet" }));
  view.rerender(
    <ReportExportDialog
      create={second.create}
      capture={report}
      canCapture
      onClose={onClose}
    />,
  );
  expect(first.setup.dispose).toHaveBeenCalledOnce();
  expect(sheet.close).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("reportExportPassphrase")).toHaveValue("");
  view.rerender(
    <ReportExportDialog
      create={() => {
        throw platformError("denied");
      }}
      capture={report}
      canCapture
      onClose={onClose}
    />,
  );
  expect(second.setup.dispose).toHaveBeenCalledOnce();
  expect(screen.getByRole("alert")).toHaveTextContent("denied");
  expect(screen.queryByLabelText("reportExportPassphrase")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "close" }));
  expect(onClose).toHaveBeenCalledOnce();
});
it("prevents stale download navigation and exposes retry and unconfirmed cleanup without form secrets", async () => {
  const f = owner();
  render(
    <ReportExportDialog
      create={f.create}
      capture={report}
      canCapture
      onClose={vi.fn()}
    />,
  );
  act(() => f.publish({ phase: "ready", url: "/synthetic-report-download" }));
  expect(
    fireEvent.click(screen.getByRole("link", { name: "reportExportSave" })),
  ).toBe(false);
  expect(f.setup.beginDownload).toHaveBeenCalledOnce();
  act(() => f.publish({ phase: "retry", url: null }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
  });
  expect(f.setup.retry).toHaveBeenCalledOnce();
  act(() =>
    f.publish({
      phase: "complete",
      receipt: { delivery: "delivered", cleanup: "pending", bytes: 42 },
    }),
  );
  expect(screen.getByText("reportExportComplete")).toBeVisible();
  expect(screen.getByText("reportExportCleanup")).toBeVisible();
  expect(screen.queryByLabelText("reportExportPassphrase")).toBeNull();
});
it("closes a shown recovery sheet on scope disposal and clears secrets even when capture fails", async () => {
  const f = owner();
  render(
    <ReportExportDialog
      create={f.create}
      capture={() => {
        throw platformError("retry_later");
      }}
      canCapture
      onClose={vi.fn()}
    />,
  );
  enroll();
  fireEvent.click(screen.getByRole("button", { name: "recoverySheet" }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "reportExportCreate" }));
  });
  expect(f.setup.start).not.toHaveBeenCalled();
  expect(screen.getByLabelText("reportExportPassphrase")).toHaveValue("");
  expect(screen.getByLabelText("reportExportConfirm")).toHaveValue("");
  expect(sheet.close).toHaveBeenCalledOnce();
  enroll();
  fireEvent.click(screen.getByRole("button", { name: "recoverySheet" }));
  act(() => f.publish({ phase: "closed" }));
  expect(sheet.close).toHaveBeenCalledTimes(2);
  expect(screen.queryByLabelText("reportExportPassphrase")).toBeNull();
});
