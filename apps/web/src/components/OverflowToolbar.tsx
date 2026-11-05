import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { IonItem, IonLabel, IonList } from "@ionic/react";
import { ellipsisHorizontalOutline } from "ionicons/icons";
import { useTranslation } from "react-i18next";
import { StandardModalLayout } from "../StandardModalLayout.js";
import { toolbarVisibleCounts } from "../toolbar-layout.js";
import { Toolbar } from "./Toolbar.js";
import { Icon } from "./Icon.js";
import { IconButton } from "./IconButton.js";

export interface ToolbarItem extends Pick<
  ComponentProps<typeof Icon>,
  "ionIcon" | "icon"
> {
  id: string;
  label: string;
  disabled: boolean;
  onClick(): void;
}

/** Retained measured overflow; modal composition stays outside the toolbar frame. */
export function OverflowToolbar({
  leftItems,
  rightItems,
}: {
  leftItems: readonly ToolbarItem[];
  rightItems: readonly ToolbarItem[];
}) {
  const { t } = useTranslation();
  const toolbar = useRef<HTMLDivElement>(null);
  const measuredLeft = useRef<HTMLDivElement>(null);
  const measuredRight = useRef<HTMLDivElement>(null);
  const measuredOverflow = useRef<HTMLButtonElement>(null);
  const leftGroup = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const active = useRef(true);
  const pending = useRef<string | null>(null);
  const focusFrame = useRef<number | undefined>(undefined);
  const [visible, setVisible] = useState({ left: 0, right: 0 });
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const root = toolbar.current,
      left = measuredLeft.current,
      right = measuredRight.current;
    const overflow = measuredOverflow.current,
      group = leftGroup.current;
    if (!root || !left || !right || !overflow || !group) return;
    let disposed = false,
      frame: number | undefined;
    const measure = () => {
      if (disposed) return;
      const style = getComputedStyle(root);
      const width = root.getBoundingClientRect().width;
      if (width < 50) return;
      const next = toolbarVisibleCounts({
        available:
          width -
          Number.parseFloat(style.paddingLeft) -
          Number.parseFloat(style.paddingRight),
        left: Array.from(
          left.children,
          (child) => child.getBoundingClientRect().width,
        ),
        right: Array.from(
          right.children,
          (child) => child.getBoundingClientRect().width,
        ),
        gap: Number.parseFloat(getComputedStyle(group).columnGap) || 0,
        overflowWidth: overflow.getBoundingClientRect().width,
      });
      setVisible((previous) =>
        previous.left === next.left && previous.right === next.right
          ? previous
          : next,
      );
    };
    const observer = new ResizeObserver(() => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    for (const target of [root, left, right, overflow])
      observer.observe(target);
    measure();
    void document.fonts.ready.then(measure);
    return () => {
      disposed = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [leftItems.length, rightItems.length]);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      pending.current = null;
      if (focusFrame.current !== undefined)
        cancelAnimationFrame(focusFrame.current);
    };
  }, []);
  const overflowItems = [
    ...rightItems.slice(visible.right),
    ...leftItems.slice(visible.left),
  ];
  useEffect(() => {
    if (open && overflowItems.length === 0) setOpen(false);
  }, [open, overflowItems.length]);
  const button = (item: ToolbarItem, measurement = false) => (
    <IconButton
      key={item.id}
      ionIcon={item.ionIcon}
      icon={item.icon}
      ariaLabel={item.label}
      disabled={item.disabled}
      {...(measurement ? {} : { onClick: item.onClick })}
    />
  );
  return (
    <>
      <Toolbar ref={toolbar}>
        <div className="eb-toolbar-measure" aria-hidden="true" inert>
          <div ref={measuredLeft} className="eb-toolbar-measure-group">
            {leftItems.map((item) => button(item, true))}
          </div>
          <div ref={measuredRight} className="eb-toolbar-measure-group">
            {rightItems.map((item) => button(item, true))}
          </div>
          <IconButton
            ref={measuredOverflow}
            ionIcon={ellipsisHorizontalOutline}
            ariaLabel={t("moreOptions")}
          />
        </div>
        <div ref={leftGroup} className="eb-toolbar-left">
          {leftItems.slice(0, visible.left).map((item) => button(item))}
        </div>
        <div className="eb-toolbar-right">
          {rightItems.slice(0, visible.right).map((item) => button(item))}
          {overflowItems.length > 0 && (
            <IconButton
              ref={trigger}
              ionIcon={ellipsisHorizontalOutline}
              ariaLabel={t("moreOptions")}
              onClick={() => setOpen(true)}
              className="eb-overflow-trigger"
            />
          )}
        </div>
      </Toolbar>
      <StandardModalLayout
        isOpen={open}
        title={t("moreOptions")}
        className="eb-toolbar-overflow-modal"
        onClose={() => {
          setOpen(false);
          const id = pending.current;
          pending.current = null;
          if (!active.current) return;
          if (id !== null) {
            const action = [...leftItems, ...rightItems].find(
              (item) => item.id === id,
            );
            if (action && !action.disabled) {
              action.onClick();
              return;
            }
          }
          focusFrame.current = requestAnimationFrame(() => {
            if (active.current)
              (
                trigger.current ??
                toolbar.current?.querySelector<HTMLButtonElement>(
                  ".eb-toolbar-left button:not(:disabled), .eb-toolbar-right button:not(:disabled)",
                )
              )?.focus();
          });
        }}
      >
        <IonList>
          {overflowItems.map((item) => (
            <IonItem
              key={item.id}
              button
              disabled={item.disabled}
              onClick={() => {
                if (item.disabled || pending.current !== null) return;
                pending.current = item.id;
                setOpen(false);
              }}
            >
              <Icon
                ionIcon={item.ionIcon}
                icon={item.icon}
                size="1.25rem"
                style={{ marginRight: "12px" }}
              />
              <IonLabel>{item.label}</IonLabel>
            </IonItem>
          ))}
        </IonList>
      </StandardModalLayout>
    </>
  );
}
