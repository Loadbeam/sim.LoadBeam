import { useId, useState } from "react";
import { worstCase } from "./story.ts";

const DEFAULT_INTERVAL = 30;
const WINDOW = 130;

export function TuneDemo() {
  const id = useId();
  const [interval, setInterval] = useState(DEFAULT_INTERVAL);
  const outage = worstCase(interval);
  const before = worstCase(DEFAULT_INTERVAL);
  const saved = before - outage;

  return (
    <div className="tune">
      <p className="tune-result" role="status">
        <strong>{outage} s</strong>
        <span>
          {saved === 0
            ? "of errors with the AWS default"
            : `of errors, ${Math.abs(saved)} s ${saved > 0 ? "less" : "more"} than the default`}
        </span>
      </p>
      <svg
        className="tune-plot"
        viewBox={`0 0 ${WINDOW} 20`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <rect className="ok" width={WINDOW} height="20" />
        <rect className="bad" x="6" width={outage} height="20" />
        <rect className="was" x="6" width={before} height="20" />
      </svg>
      <label htmlFor={id}>
        <code>HealthCheckIntervalSeconds</code> <output>{interval}</output>
      </label>
      <input
        id={id}
        type="range"
        min={5}
        max={60}
        step={5}
        value={interval}
        onChange={(event) => setInterval(Number(event.target.value))}
      />
      <p className="small">
        Longest wait before an ALB stops using a dead target: two failed checks
        and a five second timeout. Checking more often also means more checks,
        and a busy target is easier to mistake for a dead one.
      </p>
    </div>
  );
}
