import type { PointerEvent, ReactNode } from "react";

/**
 * ドラッグで隣の領域の大きさを変える取っ手。
 * axis が "x" なら左右に、"y" なら上下にドラッグし、押した位置からの移動量を onResize に渡す。
 */
export const ResizeHandle = (props: {
  axis: "x" | "y";
  className: string;
  label: string;
  onResizeStart: () => void;
  onResize: (delta: number) => void;
}): ReactNode => {
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const target = event.currentTarget;
    const origin = props.axis === "x" ? event.clientX : event.clientY;
    target.setPointerCapture(event.pointerId);
    props.onResizeStart();
    const move = (moveEvent: globalThis.PointerEvent) =>
      props.onResize((props.axis === "x" ? moveEvent.clientX : moveEvent.clientY) - origin);
    const end = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", end);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);
  };
  return (
    <div
      role="separator"
      aria-orientation={props.axis === "x" ? "vertical" : "horizontal"}
      aria-label={props.label}
      title={props.label}
      className={`z-10 touch-none bg-transparent transition-colors hover:bg-primary/60 active:bg-primary ${props.axis === "x" ? "cursor-col-resize" : "cursor-row-resize"} ${props.className}`}
      onPointerDown={onPointerDown}
    />
  );
};
