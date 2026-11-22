import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { afterEach, expect, it } from "vitest";
import {
  createPersonalNotificationsSession,
  platformError,
  type NotificationReadReceipt,
} from "@essential-budget/platform";
import { notificationOwnerFixture } from "./notification-owner-fixture.js";
import {
  notificationId as id,
  notificationItem,
} from "./notification-fixture.js";
import { useNotificationActions } from "../src/useNotificationActions.js";

const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));
async function setup(count = 1) {
  const f = notificationOwnerFixture(count);
  stops.push(f.dispose);
  await f.owner.refresh();
  const locale = await createLocaleSession({
    store: {
      read: () => ({ language: "en", formatLocale: "en-US", theme: "light" }),
      write: () => {},
    },
    browserLanguage: "en",
    timeZone: "UTC",
    development: true,
    reportMissing: () => {},
  });
  stops.push(locale.dispose);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <LocaleProvider session={locale}>{children}</LocaleProvider>
  );
  const hook = renderHook(() => useNotificationActions(f.owner), { wrapper });
  return { ...f, ...hook, wrapper };
}

it("captures every original unread target across pages before writes and excludes a later arrival", async () => {
  const f = await setup(205);
  f.data.markNotificationsRead.mockImplementationOnce(
    async (_context, command) => {
      f.setRows([...f.getRows(), { ...notificationItem(), id: id(999) }]);
      return f.commit(command);
    },
  );
  await act(() => f.result.current.markAll());
  expect(
    f.data.markNotificationsRead.mock.calls.map(
      (call) => call[1].targets.length,
    ),
  ).toEqual([100, 100, 5]);
  expect(
    f.data.markNotificationsRead.mock.calls
      .flatMap((call) => call[1].targets)
      .map((target) => target.notificationId),
  ).toEqual(Array.from({ length: 205 }, (_, index) => id(501 + index)));
  expect(f.result.current.result).toMatchObject({
    succeeded: 205,
    changed: 205,
    failed: 0,
    uncertain: 0,
  });
  expect(f.owner.getSnapshot().unreadCount).toBe(1);
  expect(f.getRows().at(-1)?.readAt).toBeNull();
});

it("shows ordered mixed outcomes and explicitly replaces only the original uncertain result", async () => {
  const f = await setup(205);
  f.data.markNotificationsRead
    .mockImplementationOnce(async (_context, command) => {
      f.commit(command);
      throw platformError("transport_outcome_unknown");
    })
    .mockRejectedValueOnce(platformError("version_conflict"));
  await act(() => f.result.current.markAll());
  expect(f.result.current.result).toMatchObject({
    succeeded: 5,
    failed: 100,
    uncertain: 100,
  });
  expect(f.result.current.result?.items.map((item) => item.status)).toEqual([
    "uncertain",
    "failed",
    "committed",
  ]);
  const original = f.data.markNotificationsRead.mock.calls[0]![1];
  expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(3);
  await act(() => f.result.current.retry(original.requestId));
  expect(f.data.markNotificationsRead.mock.calls[3]![1]).toEqual(original);
  expect(f.result.current.result).toMatchObject({
    succeeded: 105,
    failed: 100,
    uncertain: 0,
  });
  expect(f.owner.getSnapshot().pending).toEqual([]);
});

it("cancels capture after unmount without submitting a partial selection", async () => {
  const f = await setup(101);
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const originalRead = f.data.readNotificationInbox.getMockImplementation()!;
  f.data.readNotificationInbox.mockImplementationOnce(async (...args) => {
    await held;
    return originalRead(...args);
  });
  let pending: Promise<void> = Promise.resolve();
  act(() => {
    pending = f.result.current.markAll();
  });
  await waitFor(() => expect(f.result.current.preparing).toBe(true));
  f.unmount();
  release();
  await pending;
  expect(f.data.markNotificationsRead).not.toHaveBeenCalled();
  expect(f.owner.getSnapshot().unreadCount).toBe(101);
});

it("keeps admitted writes owned after surface unmount", async () => {
  const f = await setup();
  let release: (value: NotificationReadReceipt) => void = () => {};
  const held = new Promise<NotificationReadReceipt>((resolve) => {
    release = resolve;
  });
  f.data.markNotificationsRead.mockImplementationOnce(async () => held);
  let pending: Promise<void> = Promise.resolve();
  act(() => {
    pending = f.result.current.markRead(id(501));
  });
  await waitFor(() =>
    expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1),
  );
  const command = f.data.markNotificationsRead.mock.calls[0]![1];
  f.unmount();
  release(f.commit(command));
  await pending;
  expect(f.owner.getSnapshot().pending).toEqual([]);
  expect(f.owner.getSnapshot().unreadCount).toBe(0);
});

it("retains exact uncertain intent across owner replacement and does not replay automatically", async () => {
  const f = await setup();
  f.data.markNotificationsRead.mockImplementationOnce(
    async (_context, command) => {
      f.commit(command);
      throw platformError("transport_outcome_unknown");
    },
  );
  await act(() => f.result.current.markRead(id(501)));
  const command = f.data.markNotificationsRead.mock.calls[0]![1];
  f.unmount();
  f.owner.dispose();
  const replacement = createPersonalNotificationsSession(f.options);
  stops.push(replacement.dispose);
  expect(replacement.getSnapshot().pending[0]?.command).toEqual(command);
  await replacement.refresh();
  const hook = renderHook(() => useNotificationActions(replacement), {
    wrapper: f.wrapper,
  });
  expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1);
  await act(() => hook.result.current.retry(command.requestId));
  expect(f.data.markNotificationsRead.mock.calls[1]![1]).toEqual(command);
  expect(replacement.getSnapshot().pending).toEqual([]);
});

it("refuses incomplete or changed capture and leaves all commands undispatched", async () => {
  const f = await setup(101);
  f.data.readNotificationInbox.mockRejectedValueOnce(
    platformError("version_conflict"),
  );
  await act(() => f.result.current.markAll());
  expect(f.result.current.failure?.code).toBe("version_conflict");
  expect(f.data.markNotificationsRead).not.toHaveBeenCalled();
  expect(f.result.current.busy).toBe(false);
  expect(f.result.current.preparing).toBe(false);
});

it("does not mark an already read notice again or fabricate an absent target", async () => {
  const f = await setup();
  await act(() => f.result.current.markRead(id(501)));
  await act(() => f.result.current.markRead(id(501)));
  expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1);
  await act(() => f.result.current.markRead(id(999)));
  expect(f.result.current.failure?.code).toBe("denied");
  expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1);
});

it("reports an interrupted capture when current convergence restarts history and never replays it", async () => {
  const f = await setup(101);
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const originalRead = f.data.readNotificationInbox.getMockImplementation()!;
  f.data.readNotificationInbox.mockImplementationOnce(async (...args) => {
    await held;
    return originalRead(...args);
  });
  let pending: Promise<void> = Promise.resolve();
  act(() => {
    pending = f.result.current.markAll();
  });
  await waitFor(() =>
    expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(2),
  );
  await act(async () => {
    const refreshed = f.owner.refreshObserved();
    release();
    await Promise.all([pending, refreshed]);
  });
  expect(f.result.current.failure?.code).toBe("cancelled");
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    unreadCount: 101,
  });
  expect(f.data.markNotificationsRead).not.toHaveBeenCalled();
  expect(f.result.current.busy).toBe(false);
});
