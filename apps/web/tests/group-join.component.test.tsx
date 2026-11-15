import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSyncExternalStore } from "react";
import { GroupJoinPanel } from "../src/GroupJoinPanel.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { createLocaleSession } from "../src/localization.js";
import {
  groupJoinFixture,
  joinInvitation,
  joinConnection,
} from "./group-join-fixture.js";

const navigate = vi.fn();
vi.mock("../src/useNavigation.js", () => ({
  useNavigation: () => ({ navigate }),
}));
const stops: (() => void)[] = [];
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  navigate.mockClear();
});
async function setup(
  options: {
    language?: "en" | "es";
    authenticated?: boolean;
    keyed?: boolean;
  } = {},
) {
  const f = groupJoinFixture(),
    invitation = await f.select();
  if (options.authenticated) await f.authenticate();
  const language = options.language ?? "en";
  const locale = await createLocaleSession({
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
  stops.push(f.dispose, locale.dispose);
  function View() {
    const flow = useSyncExternalStore(f.links.subscribe, f.links.getSnapshot);
    const state = useSyncExternalStore(
      f.controller.subscribe,
      f.controller.getSnapshot,
    );
    const key =
      options.keyed && state.status === "ready"
        ? String(state.context.generation)
        : "guest";
    return (
      <LocaleProvider session={locale}>
        {flow.invitation && (
          <GroupJoinPanel
            key={key}
            controller={f.controller}
            links={f.links}
            invitation={flow.invitation}
          />
        )}
      </LocaleProvider>
    );
  }
  const rendered = render(<View />);
  await waitFor(() =>
    expect(rendered.container.querySelector("form")).not.toBeNull(),
  );
  function enter(email: string, password: string) {
    const inputs = rendered.container.querySelectorAll("ion-input");
    if (!inputs[0] || !inputs[1])
      throw new Error("Synthetic email/password fields required");
    fireEvent(
      inputs[0],
      new CustomEvent("ionInput", { bubbles: true, detail: { value: email } }),
    );
    fireEvent(
      inputs[1],
      new CustomEvent("ionInput", {
        bubbles: true,
        detail: { value: password },
      }),
    );
  }
  function submit() {
    const form = rendered.container.querySelector("form");
    if (!form) throw new Error("Synthetic join form required");
    fireEvent.submit(form);
  }
  return { ...f, ...rendered, invitation, enter, submit };
}
describe("mounted instance join", () => {
  it("waits for initial membership before offering authenticated admission", async () => {
    const f = await setup({ keyed: true });
    f.server.member = true;
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.hooks.beforeBootstrap = () => pending;
    fireEvent.click(screen.getByText("I already have an account"));
    f.enter("join@example.test", "original password");
    f.submit();
    try {
      await waitFor(() => expect(f.server.bootstrapReads).toBe(1));
      expect(
        screen.queryByText(
          "Join with your signed-in account. Your password will stay the same.",
        ),
      ).toBeNull();
      expect(f.container.querySelector("form")).toBeNull();
      expect(f.joins).toHaveLength(0);
    } finally {
      await act(async () => {
        release();
      });
    }
    await screen.findByText(
      "Join with your signed-in account. Your password will stay the same.",
    );
    f.submit();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/"));
    expect(f.joins).toHaveLength(1);
  });
  it("does not start sign-in after an accepted receipt observer retires the flow", async () => {
    const f = await setup();
    const signIn = vi.spyOn(f.controller, "signIn");
    f.links.subscribe(() => {
      if (f.links.getSnapshot().accepted) f.links.clear();
    });
    f.enter("join@example.test", "original password");
    f.submit();
    await waitFor(() => expect(f.links.getSnapshot().invitation).toBeNull());
    expect(signIn).not.toHaveBeenCalled();
    expect(f.joins).toHaveLength(1);
    expect(f.values.size).toBe(1);
  });
  it("reacquires admission after a same-group selection replaces the Auth owner", async () => {
    const f = await setup();
    await act(async () => {
      f.controller.select(joinConnection);
      await expect
        .poll(() => f.controller.getSnapshot().status)
        .toBe("signed-out");
    });
    f.enter("join@example.test", "original password");
    f.submit();
    await waitFor(() => expect(f.joins).toHaveLength(1));
  });
  it.each(["en", "es"] as const)(
    "sets up an account and confirms fresh membership in %s",
    async (language) => {
      const f = await setup({ language, keyed: true });
      f.enter("join@example.test", "original password");
      f.submit();
      await waitFor(() => expect(navigate).toHaveBeenCalledWith("/"));
      expect(f.joins).toHaveLength(1);
      expect(f.joins[0]).toMatchObject({
        kind: "create-account",
        token: joinInvitation.token,
      });
      expect(f.signIns).toHaveLength(1);
      expect(f.values.size).toBe(0);
      expect(f.links.getSnapshot().invitation).toBeNull();
    },
  );
  it("joins a signed-in account without sending a password", async () => {
    const f = await setup({ authenticated: true, keyed: true });
    f.submit();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/"));
    expect(f.joins[0]).toMatchObject({ kind: "existing-account" });
    expect(f.joins[0]).not.toHaveProperty("password");
    expect(f.server.bootstrapReads).toBe(2);
  });
  it("keeps the invitation through an existing member's sign-in remount until explicit acceptance", async () => {
    const f = await setup({ keyed: true });
    f.server.member = true;
    fireEvent.click(screen.getByText("I already have an account"));
    f.enter("join@example.test", "original password");
    f.submit();
    await screen.findByText(
      "Join with your signed-in account. Your password will stay the same.",
    );
    expect(f.joins).toHaveLength(0);
    expect(navigate).not.toHaveBeenCalled();
    f.submit();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/"));
    expect(f.joins).toHaveLength(1);
    expect(f.joins[0]?.kind).toBe("existing-account");
    expect(f.server.bootstrapReads).toBe(2);
  });
  it("retains the exact request after a lost response and uses explicit recovery", async () => {
    const f = await setup();
    f.server.lost = true;
    f.enter("join@example.test", "original password");
    f.submit();
    await screen.findByText(
      "An earlier attempt is saved. Continue that attempt to check its result safely.",
    );
    expect(f.joins).toHaveLength(1);
    const stored = [...f.values.values()].join("\n");
    expect(stored).not.toContain(joinInvitation.token);
    expect(stored).not.toContain("original password");
    fireEvent.click(screen.getByText("Attempt 1"));
    f.enter("join@example.test", "original password");
    f.submit();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/"));
    expect(f.joins).toHaveLength(2);
    expect(f.joins[1]).toEqual(f.joins[0]);
    expect(f.receipts.size).toBe(1);
  });
  it("keeps receipt-cleanup failure visible before navigating to valid group access", async () => {
    const f = await setup();
    vi.spyOn(f.storage, "removeItem").mockImplementation(() => {
      throw new Error("Synthetic cleanup failure");
    });
    f.enter("join@example.test", "original password");
    f.submit();
    await waitFor(() =>
      expect(f.controller.getSnapshot().status).toBe("ready"),
    );
    expect(f.controller.admissionRecoveryError()).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
    expect(
      await screen.findByText(
        "Saved joining attempts could not be read or cleared. Check that browser storage is available and retry.",
      ),
    ).toBeVisible();
    expect(f.values.size).toBe(1);
  });
  it("drops transient invitation material when the selected group disconnects", async () => {
    const f = await setup();
    act(() => f.controller.disconnect());
    await waitFor(() => expect(f.links.getSnapshot().invitation).toBeNull());
    expect(f.joins).toEqual([]);
  });
  it("cancels the visible flow without creating an account", async () => {
    const f = await setup();
    f.enter("join@example.test", "original password");
    fireEvent.click(screen.getByText("Cancel"));
    expect(f.links.getSnapshot().invitation).toBeNull();
    expect(f.joins).toEqual([]);
  });
  it("retries a failed local receipt save without another admission request", async () => {
    const f = await setup();
    let writes = 0;
    vi.mocked(f.storage.setItem).mockImplementation((key, value) => {
      writes += 1;
      if (writes > 1) throw new Error("Synthetic receipt storage failure");
      f.values.set(key, value);
    });
    f.enter("join@example.test", "original password");
    f.submit();
    await screen.findByText(
      "Your account was accepted, but the result could not be saved on this device. Continue this attempt to save it before signing in.",
    );
    expect(f.signIns).toHaveLength(0);
    vi.mocked(f.storage.setItem).mockImplementation((key, value) => {
      f.values.set(key, value);
    });
    fireEvent.click(screen.getByText("Attempt 1"));
    f.submit();
    await screen.findByText(
      "Your account was accepted. Sign in to confirm access to the group.",
    );
    f.enter("join@example.test", "original password");
    f.submit();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/"));
    expect(f.joins).toHaveLength(1);
  });
  it("retains recovery when sign-in uses another actor and finishes with the accepted account", async () => {
    const f = await setup({ keyed: true });
    f.server.actor = "00000000-0000-4000-8000-000000000099";
    f.enter("join@example.test", "original password");
    f.submit();
    await screen.findByText(
      "This invitation was accepted by a different account. Sign out and use the account from that attempt.",
    );
    expect(navigate).not.toHaveBeenCalled();
    expect(f.values.size).toBe(1);
    f.server.actor = "00000000-0000-4000-8000-000000000001";
    fireEvent.click(screen.getByText("Sign out"));
    await screen.findByText(
      "Your account was accepted. Sign in to confirm access to the group.",
    );
    f.enter("join@example.test", "original password");
    f.submit();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/"));
    expect(f.joins).toHaveLength(1);
  });
});
