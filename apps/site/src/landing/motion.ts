import { useEffect, useRef, useState } from "react";

export const prefersStill = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Whether a looping illustration should move: not under reduced motion, not
 * once its visitor pauses it, and not while it is off screen.
 */
export function useMotion<T extends Element>() {
  const place = useRef<T>(null);
  const [paused, setPaused] = useState(prefersStill);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = place.current;
    if (!element) return;
    const watch = new IntersectionObserver(([entry]) =>
      setSeen(entry?.isIntersecting ?? false),
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return {
    place,
    paused,
    moving: seen && !paused,
    toggle: () => setPaused((now) => !now),
  };
}
