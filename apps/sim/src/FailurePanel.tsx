import { display, field } from "@loadbeam/cockpit/fields.ts";
import type { Action } from "@loadbeam/cockpit/state.ts";
import { dollars, outcome } from "@loadbeam/cockpit/words.ts";
import type { Bill, BillLine } from "@loadbeam/engine/cost/bill.ts";
import type { Verdict } from "@loadbeam/engine/engine/goal.ts";
import {
  COUNTED,
  type Counted,
  type Counts,
} from "@loadbeam/engine/scenarios/failures.ts";
import type { Fix } from "@loadbeam/engine/scenarios/fixes.ts";
import { labelOf, OWN } from "@loadbeam/engine/scenarios/own.ts";
import {
  change,
  changeFor,
  type Setup,
} from "@loadbeam/engine/scenarios/setup.ts";
import { type Dispatch, useEffect, useRef } from "react";
import { besideOpener } from "./beside.ts";
import { FoldButton } from "./Folding.tsx";
import { Mark, Progress } from "./Mark.tsx";
import type { Playback } from "./playback.ts";
import { STACK_NAMES } from "./StackPanel.tsx";
import { type Results, SIDES, type Side } from "./use-results.ts";

interface Props {
  /** The failure on screen, or first in the next run. */
  selected: string;
  /** What was broken by hand, in words. */
  broken: string;
  /** Every failure there is to test. */
  listed: string[];
  ticked: string[];
  /** The failures this run has finished, whose results may show. */
  done: string[];
  onFold: () => void;
  ran: boolean;
  /** Whether the settings have changed since that run. */
  stale: boolean;
  results: Results;
  verdicts: Record<Side, Record<string, Verdict>>;
  fix: Fix | null | undefined;
  proposed: Setup;
  /** How many targets, zones or regions each counted failure breaks. */
  counts: Counts;
  /** The most each count can go to: all that the larger stack has. */
  limits: Counts;
  /** What a count does to a stack too small for it, by failure. */
  capped: Partial<Record<Counted, string>>;
  bills: Record<Side, Bill>;
  pricesFrom: string;
  playback: Playback;
  dispatch: Dispatch<Action>;
}

export function FailurePanel(props: Props) {
  const { selected, ticked, done, ran, stale, results, verdicts } = props;
  const { listed, playback, dispatch } = props;
  const builtIn = listed.filter((id) => id !== OWN);
  const alone = ticked.includes(OWN);
  const inRun = listed.filter((id) => ticked.includes(id) || done.includes(id));
  const now = useRef<HTMLLIElement>(null);
  // As one failure follows another, and its result fills in, the list keeps up.
  const finished = done.length;
  useEffect(() => {
    if (selected && finished >= 0) {
      now.current?.scrollIntoView({ block: "nearest" });
    }
  }, [selected, finished]);
  return (
    <section className="failures" aria-label="Simulations">
      <div className="head">
        <h2>
          Simulations
          {ran && (
            <small>
              {done.length} of {inRun.length} done
            </small>
          )}
        </h2>
        <FoldButton edge="right" name="Simulations" onFold={props.onFold} />
      </div>
      <div className="scroll">
        <p className="quiet intro">
          {stale
            ? "From the last run. Press Run to test the new settings."
            : "Select what to test. They run one after another. To break things yourself, select Custom, which runs alone, and click a target, zone or region in the diagram."}
        </p>
        <label className="tick all">
          <input
            type="checkbox"
            checked={builtIn.every((id) => ticked.includes(id))}
            onChange={() => dispatch({ do: "tickAll" })}
          />
          Test all {builtIn.length}
        </label>
        <ul>
          {listed.map((id) => {
            const label = labelOf(id, props.counts);
            const counted = COUNTED.find((one) => one === id);
            const tested = done.includes(id);
            const missed = tested && verdicts.proposed[id]?.met === false;
            const waiting = ran && !tested && ticked.includes(id);
            return (
              <li
                key={id}
                ref={id === selected ? now : undefined}
                className={
                  id === selected && (ticked.includes(id) || tested)
                    ? "now"
                    : undefined
                }
              >
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard selects it with its Watch button; this only widens the mouse's target. */}
                {/* biome-ignore lint/a11y/noStaticElementInteractions: the same: the Watch button is the control, this is a wider target for it. */}
                <div
                  className={tested ? "row pick" : "row"}
                  // A test that has run is selected from anywhere on its tile.
                  // Only the box ticks or unticks it.
                  onClick={(event) => {
                    const on = event.target as Element;
                    if (!tested || on.closest("input, button, .box")) return;
                    dispatch({ do: "watch", failure: id });
                  }}
                >
                  <div className="line">
                    <span
                      className={alone && id !== OWN ? "tick idle" : "tick"}
                    >
                      <label className="box">
                        <input
                          type="checkbox"
                          aria-labelledby={`failure-${id}`}
                          checked={ticked.includes(id)}
                          onChange={() => dispatch({ do: "tick", failure: id })}
                        />
                      </label>
                      <span id={`failure-${id}`}>{label}</span>
                    </span>
                    {counted && (
                      <Stepper
                        failure={counted}
                        label={label}
                        count={props.counts[counted]}
                        most={props.limits[counted]}
                        onCount={(count) =>
                          dispatch({ do: "count", failure: counted, count })
                        }
                      />
                    )}
                  </div>
                  {counted && props.capped[counted] && (
                    <p className="state quiet">{props.capped[counted]}</p>
                  )}
                  {id === OWN && (
                    <p className="state quiet">
                      {props.broken ||
                        "Nothing broken yet. Select it, then click the diagram, before or during a run. Use it to break different numbers in each stack."}
                    </p>
                  )}
                  {waiting && (
                    <p className="state quiet">
                      {id === selected ? (
                        <Progress playback={playback} />
                      ) : (
                        "Waiting"
                      )}
                    </p>
                  )}
                  {tested && (
                    <button
                      type="button"
                      className="scores"
                      aria-pressed={id === selected}
                      onClick={() => dispatch({ do: "watch", failure: id })}
                    >
                      <span className="hidden">Watch {label}.</span>
                      {SIDES.map((side) => {
                        const result = results[side][id];
                        const met = verdicts[side][id]?.met;
                        return (
                          <span key={side} className="score">
                            <span>{STACK_NAMES[side]}</span>
                            <i className={met === false ? "bad" : undefined}>
                              {met === undefined ? "" : met ? "✓" : "✕"}
                              <span className="hidden">
                                {met === undefined
                                  ? ""
                                  : met
                                    ? "Goal met."
                                    : "Goal missed."}
                              </span>
                            </i>
                            <span>{result ? outcome(result) : "Running…"}</span>
                          </span>
                        );
                      })}
                    </button>
                  )}
                  {(tested || waiting) && (
                    <Mark
                      state={
                        tested
                          ? missed
                            ? "missed"
                            : "met"
                          : id === selected
                            ? "playing"
                            : "waiting"
                      }
                      playback={playback}
                    />
                  )}
                </div>
                {missed && !stale && id === selected && (
                  <Suggestion {...props} />
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <Costs bills={props.bills} pricesFrom={props.pricesFrom} />
    </section>
  );
}

function Suggestion({ fix, proposed, dispatch }: Props) {
  if (fix === undefined) return <p className="fix">Looking for a fix…</p>;
  if (fix === null) {
    return <p className="fix">No single change here meets the goal.</p>;
  }
  const part = changeFor(proposed, fix);
  const after = change(proposed, part);
  const label = (Object.keys(part) as (keyof Setup)[])
    .map((key) => `${field(key).label} ${display(field(key), after)}`)
    .join(", ");
  const extra = Math.round(fix.costChange);
  const cost =
    extra === 0
      ? "no extra cost"
      : `${dollars(Math.abs(extra))} ${extra > 0 ? "more" : "less"} a month`;
  return (
    <button
      type="button"
      className="fix link"
      onClick={() => dispatch({ do: "proposed", part })}
    >
      Try: {label}, {cost}
    </button>
  );
}

const PARTS: [string, BillLine["part"][]][] = [
  ["Targets", ["targets"]],
  ["Load balancing", ["loadBalancer"]],
  ["Entry point", ["accelerator", "dns"]],
  ["Data out", ["dataOut"]],
];

function Costs({ bills, pricesFrom }: Pick<Props, "bills" | "pricesFrom">) {
  const part = (side: Side, parts: BillLine["part"][]) =>
    bills[side].lines
      .filter((line) => parts.includes(line.part))
      .reduce((sum, { total }) => sum + total, 0);
  return (
    <div className="costs">
      <table>
        <caption>Cost a month</caption>
        <thead>
          <tr>
            <td />
            <th scope="col">Current</th>
            <th scope="col">Proposed</th>
          </tr>
        </thead>
        <tbody>
          {PARTS.map(([name, parts]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              {SIDES.map((side) => (
                <td key={side}>{dollars(part(side, parts))}</td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            {SIDES.map((side) => (
              <td key={side}>{dollars(bills[side].total)}</td>
            ))}
          </tr>
        </tfoot>
      </table>
      <p className="quiet">
        AWS list prices from {pricesFrom}.{" "}
        <button type="button" className="link" popoverTarget="not-counted">
          What is not counted?
        </button>
      </p>
      <div
        id="not-counted"
        popover="auto"
        className="help"
        onBeforeToggle={besideOpener}
      >
        <strong>An estimate for comparing designs</strong>
        <p>
          Not counted: storage, NAT, cross-zone traffic, public IPv4 addresses,
          taxes and your discounts. A month is 730 hours at normal traffic. With
          auto scaling, the targets per zone are counted, not what it adds at
          peak.
        </p>
        <a href="https://calculator.aws/" target="_blank" rel="noreferrer">
          Open the AWS Pricing Calculator
        </a>
      </div>
    </div>
  );
}

// Each count's group and buttons, by what the count is of. The failure's own
// name holds the number, so these do not.
const HOW_MANY: Record<Counted, [group: string, fewer: string, more: string]> =
  {
    target: [
      "Targets that crash",
      "One fewer target crashes",
      "One more target crashes",
    ],
    slow: [
      "Targets that slow down",
      "One fewer target slows down",
      "One more target slows down",
    ],
    zone: ["Zones to lose", "Lose one zone fewer", "Lose one more zone"],
    region: [
      "Regions to lose",
      "Lose one region fewer",
      "Lose one more region",
    ],
  };

/** Fewer or more of what a failure breaks, from one up to all there is. */
function Stepper(props: {
  failure: Counted;
  /** The failure's name with its count, said when the count changes. */
  label: string;
  count: number;
  most: number;
  onCount: (count: number) => void;
}) {
  const { failure, label, count, most, onCount } = props;
  const [group, fewer, more] = HOW_MANY[failure];
  // aria-disabled rather than disabled, so focus stays on a button at its end.
  return (
    <fieldset className="count">
      <legend className="hidden">{group}</legend>
      <button
        type="button"
        aria-label={fewer}
        aria-disabled={count <= 1}
        onClick={() => count > 1 && onCount(count - 1)}
      >
        −
      </button>
      <span className="value" aria-hidden="true">
        {count}
      </span>
      <span className="hidden" aria-live="polite">
        {label}
      </span>
      <button
        type="button"
        aria-label={more}
        aria-disabled={count >= most}
        onClick={() => count < most && onCount(count + 1)}
      >
        +
      </button>
    </fieldset>
  );
}
