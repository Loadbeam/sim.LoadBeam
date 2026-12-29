import type { Panel } from "@loadbeam/cockpit/state.ts";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Finish } from "./Finish.tsx";
import { STEPS } from "./tour.ts";
import { useSample } from "./tour-sample.ts";

/** Room between the outline and what it surrounds, and between it and the card. */
const PAD = 4;
const GAP = 14;
/** Narrower than this, the card is a sheet along the bottom or the top. */
const SHEET = 720;

interface Props {
  /** The index of the step on show. */
  at: number;
  onGo: (step: number) => void;
  onClose: () => void;
  onPanel: (panel: Panel) => void;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Everything the step points at, as one box, or null when none is drawn. */
function boxOf(selector: string): Box | null {
  const rects = [...document.querySelectorAll(selector)]
    .map((element) => element.getBoundingClientRect())
    .filter(({ width, height }) => width > 0 && height > 0);
  if (rects.length === 0) return null;
  return {
    left: Math.max(0, Math.min(...rects.map((r) => r.left)) - PAD),
    top: Math.max(0, Math.min(...rects.map((r) => r.top)) - PAD),
    right: Math.min(innerWidth, Math.max(...rects.map((r) => r.right)) + PAD),
    bottom: Math.min(
      innerHeight,
      Math.max(...rects.map((r) => r.bottom)) + PAD,
    ),
  };
}

/** Beside the box where there is room, short boxes first below or above. */
function cardAt(box: Box | null, width: number, height: number) {
  const fitsX = (x: number) => x >= 8 && x + width <= innerWidth - 8;
  const fitsY = (y: number) => y >= 8 && y + height <= innerHeight - 8;
  const clampX = (x: number) =>
    Math.min(Math.max(8, x), innerWidth - width - 8);
  const clampY = (y: number) =>
    Math.min(Math.max(8, y), innerHeight - height - 8);
  const corner = { x: innerWidth - width - 16, y: innerHeight - height - 16 };
  if (!box) return corner;
  const sides = [
    { x: box.right + GAP, y: clampY(box.top) },
    { x: box.left - GAP - width, y: clampY(box.top) },
  ];
  const ends = [
    { x: clampX(box.left), y: box.bottom + GAP },
    { x: clampX(box.left), y: box.top - GAP - height },
  ];
  const short = box.bottom - box.top < innerHeight / 3;
  const order = short ? [...ends, ...sides] : [...sides, ...ends];
  return order.find(({ x, y }) => fitsX(x) && fitsY(y)) ?? corner;
}

export function Tour({ at, onGo, onClose, onPanel }: Props) {
  const card = useRef<HTMLDialogElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const index = at;
  const step = STEPS[index] ?? null;
  const sample = useSample(true);
  const ready = sample !== null && !(sample instanceof Error);

  useEffect(() => card.current?.showModal(), []);
  // Each step is read from its title, as a new window would be.
  useEffect(() => {
    heading.current?.focus();
  }, [index]);
  useEffect(() => {
    if (step?.panel) onPanel(step.panel);
  }, [step, onPanel]);

  // Follows its target as the page lays out, scrolls or loads the sample.
  useLayoutEffect(() => {
    if (!step) return;
    let frame = 0;
    let last = "";
    const follow = () => {
      const box = boxOf(step.target);
      const dialog = card.current;
      const outline = ring.current;
      if (dialog && outline) {
        const sheet = innerWidth < SHEET;
        const low = box !== null && box.top + box.bottom > innerHeight;
        const spot = cardAt(box, dialog.offsetWidth, dialog.offsetHeight);
        const now = JSON.stringify([box, sheet, low, spot]);
        if (now !== last) {
          last = now;
          // With nothing to point at yet, the whole page stays dimmed.
          const { left, top, right, bottom } = box ?? {
            left: innerWidth / 2,
            top: innerHeight / 2,
            right: innerWidth / 2,
            bottom: innerHeight / 2,
          };
          outline.toggleAttribute("data-empty", box === null);
          outline.style.left = `${left}px`;
          outline.style.top = `${top}px`;
          outline.style.width = `${right - left}px`;
          outline.style.height = `${bottom - top}px`;
          dialog.dataset.place = sheet ? (low ? "top" : "bottom") : "beside";
          dialog.style.left = sheet ? "" : `${spot.x}px`;
          dialog.style.top = sheet ? "" : `${spot.y}px`;
        }
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [step]);

  const last = index === STEPS.length - 1;
  return (
    <>
      {step && <div ref={ring} className="tour-ring" />}
      {step?.finish && ready && (
        <Finish {...sample} sample={step.finish} onClose={() => {}} />
      )}
      <dialog
        ref={card}
        className="tour-card step"
        aria-labelledby="tour-title"
        onCancel={(event) => {
          event.preventDefault();
          onClose();
        }}
      >
        {step && index !== null && (
          <>
            <p className="tour-note">
              Step {index + 1} of {STEPS.length}
            </p>
            <h2 id="tour-title" ref={heading} tabIndex={-1}>
              {step.title}
            </h2>
            <p>{step.body}</p>
            {/* Always there, so the change is announced when the sample arrives. */}
            <p role="status" className="tour-note">
              {step.finish
                ? sample instanceof Error
                  ? `${sample.message} The steps still say what each part does.`
                  : ready
                    ? ""
                    : "Preparing the sample…"
                : ""}
            </p>
            <div className="tour-progress" aria-hidden="true">
              {STEPS.map((one, i) => (
                <i key={one.title} data-done={i <= index ? "" : undefined} />
              ))}
            </div>
            <div className="tour-actions">
              {index > 0 && (
                <button
                  type="button"
                  className="tour-back"
                  onClick={() => onGo(index - 1)}
                >
                  Back
                </button>
              )}
              <button
                type="button"
                className="tour-next"
                onClick={() => (last ? onClose() : onGo(index + 1))}
              >
                {last ? "Done" : "Next"}
              </button>
            </div>
          </>
        )}
        {/* Last in order, so the keyboard starts on what the card is for. */}
        <button
          type="button"
          className="tour-close"
          aria-label="Close the tour"
          onClick={onClose}
        >
          ×
        </button>
      </dialog>
    </>
  );
}
