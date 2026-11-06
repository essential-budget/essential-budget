import {
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type ReactNode,
} from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useIonToast } from "@ionic/react";
import { useTranslation } from "react-i18next";
import {
  projectCategoryOrder,
  type CategoryEntity,
  type CategoryOrder,
} from "@essential-budget/platform";

export function CategoryDragRow({
  id,
  depth,
  disabled,
  children,
}: {
  id: string;
  depth: number;
  disabled: boolean;
  children(handle: ComponentPropsWithRef<"button">): ReactNode;
}) {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    isDragging,
  } = useSortable({ id, disabled });
  return (
    <li
      ref={setNodeRef}
      className={`tree-wrapper${isDragging ? " category-dragging" : ""}`}
      role="none"
      data-category-id={id}
      style={{
        paddingLeft: depth * 50,
        transform: CSS.Translate.toString(transform),
        transition: transform ? "transform 300ms ease-in-out" : undefined,
      }}
    >
      {children(
        disabled
          ? {}
          : {
              ...attributes,
              ...listeners,
              ref: setActivatorNodeRef,
              "aria-roledescription": t("categoryDragRole"),
            },
      )}
    </li>
  );
}

export function CategoryDragGroup({
  ids,
  children,
}: {
  ids: string[];
  children: ReactNode;
}) {
  return (
    <SortableContext items={ids} strategy={verticalListSortingStrategy}>
      {children}
    </SortableContext>
  );
}

export function CategoryDragTree({
  rows,
  visibleIds,
  disabled,
  onInteraction,
  onOrder,
  children,
}: {
  rows: readonly Readonly<CategoryEntity>[];
  visibleIds: readonly string[];
  disabled: boolean;
  onInteraction(active: boolean, id?: string): void;
  onOrder(category: Readonly<CategoryEntity>, order: CategoryOrder): void;
  children(activeId: string | null, depth: number | null): ReactNode;
}) {
  const { t } = useTranslation();
  const [present] = useIonToast();
  const alive = useRef(true);
  const snapshot = useRef<{
    rows: readonly Readonly<CategoryEntity>[];
    ids: readonly string[];
    id: string;
  } | null>(null);
  const [gesture, setGesture] = useState<{
    id: string;
    over: string;
    offset: number;
  } | null>(null);
  const keyboard: KeyboardCoordinateGetter = (event, args) => {
    if (event.code === "ArrowLeft" || event.code === "ArrowRight") {
      event.preventDefault();
      return {
        ...args.currentCoordinates,
        x: args.currentCoordinates.x + (event.code === "ArrowRight" ? 50 : -50),
      };
    }
    const next = sortableKeyboardCoordinates(event, args);
    return next ? { ...next, x: args.currentCoordinates.x } : undefined;
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 150, tolerance: 5 },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: keyboard }),
  );
  const finish = () => {
    if (!alive.current) return;
    snapshot.current = null;
    setGesture(null);
    onInteraction(false);
  };
  useEffect(() => {
    if (disabled && snapshot.current) {
      snapshot.current = null;
      setGesture(null);
      onInteraction(false);
    }
  }, [disabled, onInteraction]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const active = snapshot.current !== null;
      snapshot.current = null;
      if (active) onInteraction(false);
    };
  }, [onInteraction]);
  const reviewed = snapshot.current;
  const projection =
    gesture && reviewed
      ? projectCategoryOrder(
          reviewed.rows,
          reviewed.ids,
          gesture.id,
          gesture.over,
          gesture.offset,
        )
      : null;
  const name = (id: string | number) =>
    rows.find((row) => row.id === id)?.name ?? t("categories");
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      accessibility={{
        screenReaderInstructions: { draggable: t("categoryDragInstructions") },
        announcements: {
          onDragStart: ({ active }) =>
            t("categoryDragStarted", { name: name(active.id) }),
          onDragOver: ({ active, over }) =>
            over
              ? t("categoryDragOver", {
                  name: name(active.id),
                  target: name(over.id),
                })
              : t("categoryDragInvalid"),
          onDragEnd: ({ active }) =>
            t("categoryDragEnded", { name: name(active.id) }),
          onDragCancel: () => t("categoryDragCancelled"),
        },
      }}
      onDragStart={({ active }) => {
        if (disabled || !alive.current) return;
        const id = String(active.id);
        snapshot.current = { rows, ids: visibleIds, id };
        onInteraction(true, id);
        setGesture({ id, over: id, offset: 0 });
      }}
      onDragMove={({ delta }) =>
        setGesture((prior) => (prior ? { ...prior, offset: delta.x } : null))
      }
      onDragOver={({ over }) =>
        setGesture((prior) =>
          prior ? { ...prior, over: over ? String(over.id) : "" } : null,
        )
      }
      onDragCancel={finish}
      onDragEnd={({ over, delta }) => {
        if (!alive.current) return;
        const reviewed = snapshot.current;
        finish();
        if (disabled || !reviewed || !over) return;
        const category = reviewed.rows.find((row) => row.id === reviewed.id);
        const move = projectCategoryOrder(
          reviewed.rows,
          reviewed.ids,
          reviewed.id,
          String(over.id),
          delta.x,
        );
        if (category && move) onOrder(category, move.order);
        else if (
          category &&
          (String(over.id) !== category.id || Math.abs(delta.x) >= 25)
        )
          void present({
            message: t("categoryDragRefused"),
            color: "warning",
            duration: 4000,
          }).catch(() => {});
      }}
    >
      {children(gesture?.id ?? null, projection?.depth ?? null)}
      <DragOverlay dropAnimation={null} />
    </DndContext>
  );
}
