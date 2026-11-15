import { useEffect, useRef, useState } from "react";
import {
  NOTIFICATION_READ_BATCH_LIMIT,
  notificationReadBatchCommands,
  notificationReadBatchResult,
  platformError,
  type NotificationReadBatchResult,
  type PersonalNotificationsSession,
  type PlatformError,
} from "@essential-budget/platform";
import { useApiRequest } from "./useApiRequest.js";

/** Surface cancellation stops capture; admitted original writes remain owned by the browser session. */
export function useNotificationActions(owner: PersonalNotificationsSession) {
  const { request } = useApiRequest(),
    operation = useRef(false),
    mounted = useRef(true);
  const [busy, setBusy] = useState(false),
    [preparing, setPreparing] = useState(false);
  const [result, setResult] =
    useState<Readonly<NotificationReadBatchResult> | null>(null);
  const [failure, setFailure] = useState<PlatformError | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, [owner]);
  function begin() {
    if (operation.current || owner.getSnapshot().closed) return false;
    operation.current = true;
    setBusy(true);
    setFailure(null);
    setResult(null);
    return true;
  }
  function finish() {
    operation.current = false;
    if (mounted.current && !owner.getSnapshot().closed) {
      setBusy(false);
      setPreparing(false);
    }
  }
  function requireCurrent() {
    const state = owner.getSnapshot();
    if (
      state.status !== "ready" ||
      !state.inbox ||
      state.refreshing ||
      state.refreshRequired ||
      state.recoveryError ||
      state.pending.length ||
      state.bulk
    )
      throw platformError("retry_later");
    return state.inbox;
  }
  async function markRead(notificationId: string) {
    if (!begin()) return;
    try {
      await request(
        async () => {
          const row = requireCurrent().items.find(
            (row) => row.id === notificationId,
          );
          if (!row) throw platformError("denied");
          if (row.readAt !== null) return;
          await owner.markRead({
            command: "notification.mark-read",
            requestId: crypto.randomUUID(),
            targets: [{ notificationId: row.id, expectedVersion: row.version }],
          });
        },
        {
          context: "notification-read",
          showErrorToast: false,
          onError: setFailure,
        },
      );
    } finally {
      finish();
    }
  }
  async function markAll() {
    if (!begin()) return;
    setPreparing(true);
    try {
      await request(
        async ({ signal }) => {
          let inbox = requireCurrent();
          while (inbox.nextAfter !== null) {
            if (signal.aborted) throw platformError("cancelled");
            inbox = await owner.loadMore();
          }
          if (signal.aborted) throw platformError("cancelled");
          const commands = notificationReadBatchCommands(
            inbox,
            Array.from(
              {
                length: Math.ceil(
                  inbox.unreadCount / NOTIFICATION_READ_BATCH_LIMIT,
                ),
              },
              () => crypto.randomUUID(),
            ),
          );
          if (mounted.current && !owner.getSnapshot().closed)
            setPreparing(false);
          return owner.markMany(commands);
        },
        {
          context: "notification-read-all",
          showErrorToast: false,
          onSuccess: setResult,
          onError: setFailure,
        },
      );
    } finally {
      finish();
    }
  }
  async function retry(requestId: string) {
    if (operation.current || owner.getSnapshot().closed) return;
    operation.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await request(() => owner.retry(requestId), {
        context: "notification-read-recovery",
        showErrorToast: false,
        onError: setFailure,
        onSuccess: (receipt) =>
          setResult(
            (previous) =>
              previous &&
              notificationReadBatchResult(
                previous.items.map((item) => item.command),
                previous.items.map((item) =>
                  item.command.requestId === requestId
                    ? { status: "fulfilled", value: receipt }
                    : item.status === "committed"
                      ? { status: "fulfilled", value: item.receipt }
                      : { status: "rejected", reason: item.error },
                ),
                receipt.actorId,
              ),
          ),
      });
    } finally {
      finish();
    }
  }
  async function refresh() {
    if (!begin()) return;
    try {
      await request(() => owner.refresh(), {
        context: "notifications-refresh",
        showErrorToast: false,
        onError: setFailure,
      });
    } finally {
      finish();
    }
  }
  async function loadMore() {
    if (!begin()) return;
    try {
      await request(() => owner.loadMore(), {
        context: "notifications-more",
        showErrorToast: false,
        onError: setFailure,
      });
    } finally {
      finish();
    }
  }
  function recover() {
    if (!begin()) return;
    try {
      owner.recover();
    } finally {
      finish();
    }
  }
  return {
    busy,
    preparing,
    result,
    failure,
    markRead,
    markAll,
    retry,
    refresh,
    loadMore,
    recover,
  };
}
