import type { ToggleEvent } from "react";

const GAP = 6;
/** Keeps the box this far inside the window. */
const EDGE = 8;

/**
 * Opens a popover next to the button that opened it, under it or above it,
 * whichever has more room, instead of in the middle of the window. It is placed
 * before it shows, so it never shows anywhere else first.
 */
export function besideOpener(event: ToggleEvent<HTMLElement>): void {
  if (event.newState !== "open") return;
  const box = event.currentTarget;
  const by = document.querySelector(`[popovertarget="${box.id}"]`);
  if (!by) return;
  const at = by.getBoundingClientRect();
  const width = Math.min(box.offsetWidth || 340, window.innerWidth - 2 * EDGE);
  const room = { below: window.innerHeight - at.bottom, above: at.top };
  const under = room.below >= room.above;
  const left = Math.min(
    Math.max(EDGE, at.left),
    window.innerWidth - width - EDGE,
  );
  Object.assign(box.style, {
    left: `${left}px`,
    top: under ? `${at.bottom + GAP}px` : "auto",
    bottom: under ? "auto" : `${window.innerHeight - at.top + GAP}px`,
    maxHeight: `${(under ? room.below : room.above) - GAP - EDGE}px`,
  });
}
