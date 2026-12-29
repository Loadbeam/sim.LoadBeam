import { useEffect, useState } from "react";

/** Waits this long after typing, so half a number never starts a run. */
const SETTLE_MS = 500;

interface Props {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (value: number) => void;
}

/** A number that applies once it is complete, and returns to a valid value. */
export function NumberField(props: Props) {
  const { id, label, value, min, max, step = 1, onCommit } = props;
  const [text, setText] = useState(String(value));
  // Another setting can limit this one, so after a commit the text is whatever
  // was applied, even when that is the value it had before.
  const [commits, setCommits] = useState(0);
  useEffect(() => setText(String(value)), [value, commits]);

  const commit = () => {
    const number = Number.parseFloat(text);
    if (Number.isNaN(number)) {
      setText(String(value));
      return;
    }
    const whole = step >= 1 ? Math.round(number) : number;
    const next = Math.max(min, Math.min(max, whole));
    setText(String(next));
    if (next === value) return;
    onCommit(next);
    setCommits((n) => n + 1);
  };
  // Only for typing and the arrows. Leaving the field applies at once.
  useEffect(() => {
    const number = Number.parseFloat(text);
    if (number === value || !(number >= min && number <= max)) return;
    const timer = setTimeout(commit, SETTLE_MS);
    return () => clearTimeout(timer);
  });

  return (
    <input
      id={id}
      type="number"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}
