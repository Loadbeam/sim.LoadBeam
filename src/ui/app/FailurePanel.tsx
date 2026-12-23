import { type Dispatch, useEffect, useRef } from "react";
import type { Bill, BillLine } from "../../cost/bill.ts";
import type { Verdict } from "../../engine/goal.ts";
import type { Fix } from "../../scenarios/fixes.ts";
import { labelOf, OWN } from "../../scenarios/own.ts";
import type { RegionId } from "../../scenarios/places.ts";
import { change, changeFor, type Setup } from "../../scenarios/setup.ts";
import { FoldButton } from "./Folding.tsx";
import { display, field } from "./fields.ts";
import { Mark, Progress } from "./Mark.tsx";
import type { Playback } from "./playback.ts";
import { STACK_NAMES } from "./StackPanel.tsx";
import type { Action } from "./state.ts";
import { type Results, SIDES, type Side } from "./use-results.ts";
import { dollars, outcome } from "./words.ts";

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
  /** The region "Lose a region" takes down, or null for each main region. */
  lost: RegionId | null;
  /** Every region either stack runs in. */
  regions: RegionId[];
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
  // As one failure follows another, the list keeps up.
  useEffect(() => {
    if (selected) now.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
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
            const label = labelOf(id);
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
                <div className="row">
                  <label className={alone && id !== OWN ? "tick idle" : "tick"}>
                    <input
                      type="checkbox"
                      checked={ticked.includes(id)}
                      onChange={() => dispatch({ do: "tick", failure: id })}
                    />
                    {label}
                  </label>
                  {id === "region" && (
                    <label className="lost">
                      <span className="hidden">Region to lose</span>
                      <select
                        value={props.lost ?? ""}
                        onChange={(event) =>
                          dispatch({
                            do: "lost",
                            lost: (event.target.value ||
                              null) as RegionId | null,
                          })
                        }
                      >
                        <option value="">Each stack's main region</option>
                        {props.regions.map((region) => (
                          <option key={region} value={region}>
                            {region}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {id === OWN && (
                    <p className="state quiet">
                      {props.broken ||
                        "Nothing broken yet. Select it, then click the diagram, before or during a run."}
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
                          ? "done"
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
        <Costs bills={props.bills} pricesFrom={props.pricesFrom} />
      </div>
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
      <div id="not-counted" popover="auto" className="help">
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
