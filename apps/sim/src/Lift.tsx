import {
  type KeyboardEvent,
  type PointerEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** How far one arrow key moves it; Page Up and Page Down move three times as far. */
const STEP = 30;

interface Props {
  /** How far the bar stands above its usual top, in pixels. */
  raise: number;
  onRaise: (raise: number) => void;
}

/**
 * A handle on the bottom bar's top edge. It raises the bar over the diagram,
 * which keeps its size behind it, as far as half the screen.
 */
export function Lift({ raise, onRaise }: Props) {
  const handle = useRef<HTMLDivElement>(null);
  const start = useRef<{ y: number; raise: number } | null>(null);
  const [most, setMost] = useState(0);
  const latest = useRef(raise);
  latest.current = raise;
  // Half the window, less the bar's own usual height.
  useLayoutEffect(() => {
    const measure = () => {
      const bar = handle.current?.closest("footer");
      if (!bar) return;
      const usual = bar.offsetHeight - latest.current;
      const limit = Math.max(0, Math.round(innerHeight / 2 - usual));
      setMost(limit);
      if (latest.current > limit) onRaise(limit);
    };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [onRaise]);
  const to = (next: number) =>
    onRaise(Math.round(Math.min(most, Math.max(0, next))));

  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    to(start.current.raise + start.current.y - event.clientY);
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = {
      ArrowUp: raise + STEP,
      ArrowDown: raise - STEP,
      PageUp: raise + 3 * STEP,
      PageDown: raise - 3 * STEP,
      Home: 0,
      End: most,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    to(next);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> cannot be focused or dragged.
    <div
      ref={handle}
      role="separator"
      tabIndex={0}
      className="lift"
      aria-orientation="horizontal"
      aria-label="Height of the bottom panel"
      aria-valuenow={raise}
      aria-valuemin={0}
      aria-valuemax={most}
      aria-valuetext={
        raise === 0 ? "Its usual height" : `${raise} pixels over the diagram`
      }
      title="Drag up to see more over the diagram. Double click to put it back."
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { y: event.clientY, raise };
      }}
      onPointerMove={drag}
      onPointerUp={() => {
        start.current = null;
      }}
      onPointerCancel={() => {
        start.current = null;
      }}
      onKeyDown={keys}
      onDoubleClick={() => to(0)}
    >
      <span className="grip" aria-hidden="true" />
    </div>
  );
}
