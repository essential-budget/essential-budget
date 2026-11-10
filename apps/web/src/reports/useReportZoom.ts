import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { select } from "d3-selection";
import {
  zoom,
  zoomIdentity,
  type D3ZoomEvent,
  type ZoomBehavior,
} from "d3-zoom";
import { reportZoomLevel, reportZoomScroll } from "./chart-layout.js";

export function useReportZoom() {
  const [level, setLevel] = useState(1);
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const target = useRef<HTMLDivElement | null>(null);
  const levelRef = useRef(1);
  const behavior = useRef<ZoomBehavior<HTMLDivElement, unknown> | null>(null);
  const updating = useRef(false);
  const scroll = useRef<{ left: number; top: number } | null>(null);
  const attach = useCallback((element: HTMLDivElement | null) => {
    target.current = element;
    setNode(element);
  }, []);
  const change = useCallback(
    (value: number, anchor?: { x: number; y: number }) => {
      const next = reportZoomLevel(value),
        previous = levelRef.current,
        element = target.current;
      if (next === previous) return;
      if (element) {
        const point = anchor ?? {
          x: element.clientWidth / 2,
          y: element.clientHeight / 2,
        };
        scroll.current = reportZoomScroll({
          left: element.scrollLeft,
          top: element.scrollTop,
          ...point,
          before: previous,
          after: next,
        });
      }
      levelRef.current = next;
      setLevel(next);
      if (element && behavior.current) {
        updating.current = true;
        try {
          select(element).call(
            behavior.current.transform,
            zoomIdentity.scale(next),
          );
        } finally {
          updating.current = false;
        }
      }
    },
    [],
  );
  useLayoutEffect(() => {
    const value = scroll.current;
    if (!node || !value) return;
    scroll.current = null;
    node.scrollLeft = value.left;
    node.scrollTop = value.top;
  }, [level, node]);
  useEffect(() => {
    if (!node) return;
    const behaviorForNode = zoom<HTMLDivElement, unknown>()
      .scaleExtent([0.5, 3])
      .filter((event: unknown) =>
        event instanceof WheelEvent
          ? event.ctrlKey || event.metaKey
          : typeof TouchEvent !== "undefined" &&
            event instanceof TouchEvent &&
            event.touches.length >= 2,
      )
      .on("zoom", (event: D3ZoomEvent<HTMLDivElement, unknown>) => {
        if (updating.current) return;
        const source: unknown = event.sourceEvent,
          rect = node.getBoundingClientRect();
        let anchor: { x: number; y: number } | undefined;
        if (source instanceof WheelEvent)
          anchor = {
            x: source.clientX - rect.left,
            y: source.clientY - rect.top,
          };
        else if (
          typeof TouchEvent !== "undefined" &&
          source instanceof TouchEvent &&
          source.touches.length >= 2
        ) {
          const first = source.touches[0]!,
            second = source.touches[1]!;
          anchor = {
            x: (first.clientX + second.clientX) / 2 - rect.left,
            y: (first.clientY + second.clientY) / 2 - rect.top,
          };
        }
        change(event.transform.k, anchor);
      });
    behavior.current = behaviorForNode;
    const selection = select(node);
    selection.call(behaviorForNode).on("dblclick.zoom", null);
    updating.current = true;
    try {
      selection.call(
        behaviorForNode.transform,
        zoomIdentity.scale(levelRef.current),
      );
    } finally {
      updating.current = false;
    }
    return () => {
      selection.on(".zoom", null);
      behavior.current = null;
      scroll.current = null;
    };
  }, [node, change]);
  const reset = useCallback(() => {
    change(1);
    scroll.current = { left: 0, top: 0 };
    if (target.current) {
      target.current.scrollLeft = 0;
      target.current.scrollTop = 0;
    }
  }, [change]);
  return { level, attach, change, reset };
}
