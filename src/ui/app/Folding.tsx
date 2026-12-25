import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useSyncExternalStore,
} from "react";
import { clampSplit, EVEN, LEAST_SPLIT, MOST_SPLIT } from "./layout.ts";

type Edge = "left" | "right";

/** Points the way the panel will move: out towards its edge, or back in. */
function Chevron({ towards }: { towards: Edge }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d={towards === "left" ? "M10 3 5 8l5 5" : "M6 3l5 5-5 5"} />
    </svg>
  );
}

/** Folds an open side panel to its rail. */
export function FoldButton(props: {
  edge: Edge;
  name: string;
  onFold: () => void;
}) {
  return (
    <button
      type="button"
      className="fold"
      aria-label={`Fold ${props.name}`}
      aria-expanded="true"
      title="Fold"
      onClick={props.onFold}
    >
      <Chevron towards={props.edge} />
    </button>
  );
}

/** A folded side panel: its name and a button to open it again. */
export function Rail(props: {
  edge: Edge;
  name: string;
  onOpen: () => void;
  children?: ReactNode;
}) {
  const { edge, name } = props;
  return (
    <nav className={`rail ${edge}`} aria-label={`${name}, folded`}>
      <button
        type="button"
        className="fold"
        aria-label={`Show ${name}`}
        aria-expanded="false"
        title="Show"
        onClick={props.onOpen}
      >
        <Chevron towards={edge === "left" ? "right" : "left"} />
      </button>
      <span className="name">{name}</span>
      {props.children}
    </nav>
  );
}

const STEP = 0.05;

/**
 * The handle between Current and Proposed. A window splitter in ARIA terms: its
 * value is Current's share of the height.
 */
/**
 * The line between the two diagrams. `split` is the upper one's share, and
 * `names` the two stacks from top to bottom.
 */
export function Divider(props: {
  split: number;
  names: [string, string];
  onSplit: (split: number) => void;
}) {
  const { split, names, onSplit } = props;
  const share = Math.round(split * 100);
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    if (!element.hasPointerCapture(event.pointerId)) return;
    const box = element.parentElement?.getBoundingClientRect();
    if (!box || box.height === 0) return;
    onSplit(clampSplit((event.clientY - box.top) / box.height));
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = {
      ArrowUp: split - STEP,
      ArrowDown: split + STEP,
      Home: LEAST_SPLIT,
      End: MOST_SPLIT,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onSplit(clampSplit(next));
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> cannot be focused or dragged.
    <div
      role="separator"
      tabIndex={0}
      className="divider"
      aria-orientation="horizontal"
      aria-label={`Resize ${names[0]} and ${names[1]}`}
      aria-valuenow={share}
      aria-valuemin={LEAST_SPLIT * 100}
      aria-valuemax={MOST_SPLIT * 100}
      aria-valuetext={`${names[0]} ${share}%, ${names[1]} ${100 - share}%`}
      title="Drag to resize. Double click to share equally."
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={drag}
      onKeyDown={keys}
      onDoubleClick={() => onSplit(EVEN.split)}
    >
      <span className="grip" aria-hidden="true" />
    </div>
  );
}

/** Two arrows, up and down: one stack goes where the other was. */
export function SwapIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5 14V2M2 5l3-3 3 3M11 2v12M8 11l3 3 3-3" />
    </svg>
  );
}

/** Enters Focus: the most room the diagrams can have, with the player kept. */
export function FocusIcon({ leave = false }: { leave?: boolean }) {
  return (
    // The corners reach the edges, so the icon is as big as the tour's ?.
    <svg viewBox="0.5 0.5 15 15" aria-hidden="true">
      <path
        d={
          leave
            ? "M6 1v5H1M10 1v5h5M6 15v-5H1M10 15v-5h5"
            : "M1 6V1h5M15 6V1h-5M1 10v5h5M15 10v5h-5"
        }
      />
    </svg>
  );
}

/** Where the three panels fit side by side. Below it they are tabs. */
const WIDE = "(width >= 1120px)";

const watchWidth = (change: () => void) => {
  const query = matchMedia(WIDE);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};

export const useWide = () =>
  useSyncExternalStore(watchWidth, () => matchMedia(WIDE).matches);
