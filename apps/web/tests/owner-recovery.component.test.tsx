import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import {
  commonEn,
  commonEs,
  parseInstanceMemberResetCode,
  parseInstanceOwnerRecoveryRequest,
  platformError,
} from "@essential-budget/platform";
import { OwnerRecoveryPanel } from "../src/OwnerRecoveryPanel.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { createLocaleSession } from "../src/localization.js";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";
import {
  ownerRecoveryFixture,
  ownerConnection,
} from "./owner-recovery-fixture.js";
vi.mock("../src/useNavigation.js", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: function Modal({
    title,
    children,
    onClose,
    onBeforeClose,
  }: ComponentProps<typeof StandardModalLayout>) {
    return (
      <div role="dialog" aria-label={title}>
        {children}
        <button
          onClick={() => {
            void Promise.resolve(
              onBeforeClose?.(new AbortController().signal),
            ).then(onClose);
          }}
        >
          Close test dialog
        </button>
      </div>
    );
  },
}));
const stops: (() => void)[] = [],
  proof = "synthetic-transient-proof";
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.restoreAllMocks();
});
async function setup(language: "en" | "es" = "en") {
  const f = ownerRecoveryFixture(),
    locale = await createLocaleSession({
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
  const view = (shown = true) => (
    <LocaleProvider session={locale}>
      {shown && (
        <OwnerRecoveryPanel owner={f.owner} connection={ownerConnection} />
      )}
    </LocaleProvider>
  );
  const rendered = render(view()),
    labels = language === "en" ? commonEn : commonEs;
  stops.push(f.dispose, locale.dispose);
  function submit(token = proof) {
    fireEvent.change(screen.getByLabelText(labels.ownerRecoveryToken), {
      target: { value: token },
    });
    const form = screen
      .getByLabelText(labels.ownerRecoveryToken)
      .closest("form");
    if (!form) throw new Error("Synthetic credential form required");
    fireEvent.submit(form);
  }
  async function find() {
    fireEvent.click(screen.getByText(labels.ownerRecoveryFind));
    fireEvent.change(screen.getByLabelText(labels.ownerRecoveryEmail), {
      target: { value: f.target.email },
    });
    submit();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }
  async function issue() {
    await find();
    fireEvent.click(screen.getByText(labels.memberResetAdminCreate));
    submit();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }
  return { ...f, ...rendered, view, labels, find, submit, createCode: issue };
}
it.each(["en", "es"] as const)(
  "requires fresh confirmation proof and shows a transient reusable reset code in %s",
  async (language) => {
    const f = await setup(language);
    expect(f.lookup).not.toHaveBeenCalled();
    await f.find();
    expect(f.generate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(f.labels.memberResetAdminCreate));
    expect(screen.getByLabelText(f.labels.ownerRecoveryToken)).toHaveValue("");
    expect(screen.getByRole("dialog")).toHaveTextContent(
      f.labels.ownerRecoveryReplace,
    );
    expect(f.issue).not.toHaveBeenCalled();
    f.submit("replacement-proof");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.issue).toHaveBeenCalledOnce();
    expect(f.issue.mock.calls[0]![0]).toMatchObject({
      managementToken: "replacement-proof",
    });
    fireEvent.click(screen.getByText(f.labels.memberResetAdminViewCode));
    const code = screen.getByLabelText(f.labels.memberResetCode);
    expect(code).toHaveAttribute("readonly");
    if (!(code instanceof HTMLTextAreaElement))
      throw new Error("Synthetic code textarea required");
    expect(
      parseInstanceMemberResetCode(code.value, ownerConnection.projectReference)
        .token,
    ).toBe(f.raw);
    expect(screen.getByRole("dialog")).toHaveTextContent(
      f.labels.ownerRecoveryCodeHelp,
    );
    const stored = JSON.stringify([...f.values.values()]);
    expect(stored).not.toContain(proof);
    expect(stored).not.toContain("replacement-proof");
    expect(stored).not.toContain(f.raw);
    f.rerender(f.view(false));
    expect(f.owner.getSnapshot().entries).toEqual([]);
    f.rerender(f.view());
    await waitFor(() =>
      expect(
        screen.getByText(f.labels.memberResetAdminNoMaterial),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText(f.labels.memberResetAdminViewCode)).toBeNull();
  },
);
it("focuses localized validation errors and clears them when the field changes", async () => {
  const f = await setup();
  fireEvent.click(screen.getByText(f.labels.ownerRecoveryFind));
  const email = screen.getByLabelText(f.labels.ownerRecoveryEmail);
  fireEvent.invalid(email);
  expect(email).toHaveAttribute("aria-invalid", "true");
  await waitFor(() =>
    expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveFocus(),
  );
  fireEvent.change(email, { target: { value: f.target.email } });
  expect(email).toHaveAttribute("aria-invalid", "false");
  f.submit("invalid private token");
  expect(screen.getByLabelText(f.labels.ownerRecoveryToken)).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(f.lookup).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(f.labels.ownerRecoveryToken), {
    target: { value: proof },
  });
  expect(within(screen.getByRole("dialog")).queryByRole("alert")).toBeNull();
});
it.each(["not-found", "ambiguous", "ineligible"] as const)(
  "keeps %s selection separate from creation",
  async (status) => {
    const f = await setup();
    f.server.status = status;
    await f.find();
    expect(screen.queryByText(f.labels.memberResetAdminCreate)).toBeNull();
    expect(f.issue).not.toHaveBeenCalled();
  },
);
it("clears denied lookup credentials and allows a new proof", async () => {
  const f = await setup();
  f.lookup.mockRejectedValueOnce(platformError("denied"));
  fireEvent.click(screen.getByText(f.labels.ownerRecoveryFind));
  fireEvent.change(screen.getByLabelText(f.labels.ownerRecoveryEmail), {
    target: { value: f.target.email },
  });
  f.submit();
  await waitFor(() =>
    expect(f.owner.ownerLookup.getSnapshot().status).toBe("denied"),
  );
  expect(screen.getByLabelText(f.labels.ownerRecoveryToken)).toHaveValue("");
  f.submit("replacement-proof");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(f.lookup).toHaveBeenCalledTimes(2);
});
it("lost issuance disables form replay and reads only the exact original with new proof", async () => {
  const f = await setup();
  await f.find();
  f.server.lost = true;
  fireEvent.click(screen.getByText(f.labels.memberResetAdminCreate));
  f.submit();
  await waitFor(() =>
    expect(
      screen.getByText(f.labels.ownerRecoveryOriginalOnly),
    ).toBeInTheDocument(),
  );
  expect(screen.getByLabelText(f.labels.ownerRecoveryToken)).toHaveValue("");
  expect(screen.getByLabelText(f.labels.ownerRecoveryToken)).toBeDisabled();
  fireEvent.click(screen.getByText("Close test dialog"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByText(f.labels.memberResetAdminCheckGrant));
  f.submit("replacement-proof");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(f.issue).toHaveBeenCalledOnce();
  expect(f.read).toHaveBeenCalledOnce();
  expect(f.read.mock.calls[0]![0]).toEqual({
    ...parseInstanceOwnerRecoveryRequest(
      f.issue.mock.calls[0]![0],
      ownerConnection.projectReference,
    ),
    command: "instance-owner-recovery.read",
    managementToken: "replacement-proof",
  });
});
it("repairs a retained receipt locally without asking for another credential", async () => {
  const f = await setup();
  await f.createCode();
  f.storage.clear();
  fireEvent.click(screen.getByText(f.labels.memberResetReloadHistory));
  await waitFor(() =>
    expect(screen.getByText(f.labels.memberResetUnsaved)).toBeInTheDocument(),
  );
  fireEvent.click(screen.getByText(f.labels.memberResetRepairStorage));
  await waitFor(() =>
    expect(screen.queryByText(f.labels.memberResetUnsaved)).toBeNull(),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(f.issue).toHaveBeenCalledOnce();
  expect(f.read).not.toHaveBeenCalled();
});
it("closing a private form clears it and owner retirement removes an open code", async () => {
  const f = await setup();
  fireEvent.click(screen.getByText(f.labels.ownerRecoveryFind));
  fireEvent.change(screen.getByLabelText(f.labels.ownerRecoveryToken), {
    target: { value: proof },
  });
  fireEvent.click(screen.getByText("Close test dialog"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await f.createCode();
  fireEvent.click(screen.getByText(f.labels.memberResetAdminViewCode));
  expect(screen.getByLabelText(f.labels.memberResetCode)).toBeInTheDocument();
  act(() => f.lifetime.abort());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText(f.labels.memberResetRetired)).toBeInTheDocument();
});
