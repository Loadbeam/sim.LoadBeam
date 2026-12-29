import { useLayoutEffect, useRef } from "react";

interface Props {
  onStart: () => void;
  onClose: () => void;
}

/**
 * The first visit's question. It paints with the page, so it stays in the
 * page's own code; the tour it starts loads only when asked for.
 */
export function Welcome({ onStart, onClose }: Props) {
  const card = useRef<HTMLDialogElement>(null);
  // Open before the first paint, so it arrives with the page and not after it.
  useLayoutEffect(() => card.current?.showModal(), []);
  return (
    <dialog
      ref={card}
      className="tour-card"
      aria-labelledby="welcome-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="welcome-title">New to the cockpit?</h2>
      <p>
        Take a two-minute tour, from setting a goal to the Terraform file and
        the report you take away.
      </p>
      <div className="tour-actions">
        <button type="button" className="tour-next" onClick={onStart}>
          Start the tour
        </button>
        <button type="button" className="tour-quiet" onClick={onClose}>
          Close
        </button>
      </div>
      <p className="tour-note">
        Shown once. Take it again from the ? in the top bar.
      </p>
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
  );
}
