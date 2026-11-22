import { useEffect, useRef, useSyncExternalStore } from "react";
import { notificationsOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import { IconButton } from "./components/IconButton.js";
import {
  useNotificationCenter,
  useNotificationUpdate,
  type NotificationCenterValue,
} from "./NotificationContext.js";
function ReadyNotificationBell({
  center,
}: {
  center: NotificationCenterValue;
}) {
  const state = useSyncExternalStore(
      center.owner.subscribe,
      center.owner.getSnapshot,
    ),
    update = useNotificationUpdate(),
    { t } = useTranslation();
  const unread =
    state.unreadCount === null
      ? undefined
      : state.unreadCount + (update.state.update ? 1 : 0);
  const button = useRef<HTMLButtonElement>(null),
    previous = useRef<number | undefined>(undefined);
  useEffect(() => {
    const before = previous.current;
    if (unread === undefined) return;
    previous.current = unread;
    if (
      before === undefined ||
      unread <= before ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const animation = button.current?.animate?.(
      [
        { transform: "rotate(0deg)" },
        { transform: "rotate(-12deg)" },
        { transform: "rotate(12deg)" },
        { transform: "rotate(0deg)" },
      ],
      { duration: 450, iterations: 2 },
    );
    return () => animation?.cancel();
  }, [unread]);
  return (
    <IconButton
      ref={button}
      ionIcon={notificationsOutline}
      ariaLabel={t("notificationsTitle")}
      {...(unread === undefined ? {} : { badgeCount: unread })}
      onClick={center.open}
    />
  );
}
export function NotificationBell() {
  const center = useNotificationCenter();
  return center ? <ReadyNotificationBell center={center} /> : null;
}
