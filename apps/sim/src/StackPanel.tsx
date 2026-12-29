import {
  type Field,
  field,
  rangeOf,
  SECTIONS,
} from "@loadbeam/cockpit/fields.ts";
import type { Action, Plan } from "@loadbeam/cockpit/state.ts";
import { LIMITS } from "@loadbeam/engine/engine/validate.ts";
import {
  COUNTRIES,
  COUNTRY_IDS,
  type CountryId,
  WORLDWIDE_SOURCE,
  worldwideShares,
} from "@loadbeam/engine/scenarios/countries.ts";
import { EXAMPLES } from "@loadbeam/engine/scenarios/examples.ts";
import {
  REGION_IDS,
  type RegionId,
  zonesIn,
} from "@loadbeam/engine/scenarios/places.ts";
import type {
  Load,
  RegionSetup,
  Setup,
  Share,
} from "@loadbeam/engine/scenarios/setup.ts";
import { type Dispatch, useRef } from "react";
import { FoldButton } from "./Folding.tsx";
import { NumberField } from "./NumberField.tsx";

// The key stays "today", as share links already made name it that way.
export const STACK_NAMES = { today: "Current", proposed: "Proposed" } as const;

interface Props {
  plan: Plan;
  dispatch: Dispatch<Action>;
}

export function StackPanel({
  plan,
  dispatch,
  onFold,
}: Props & { onFold: () => void }) {
  return (
    <section className="stacks" aria-label="Stacks">
      <div className="start">
        <label>
          Example
          <select
            value=""
            onChange={(event) =>
              dispatch({ do: "example", id: event.target.value })
            }
          >
            <option value="">Load…</option>
            {EXAMPLES.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <FoldButton edge="left" name="Customers and stacks" onFold={onFold} />
      </div>
      <div className="scroll">
        <Customers load={plan.load} dispatch={dispatch} />
        <table>
          <thead>
            <tr>
              <td />
              <th scope="col">Current</th>
              <th scope="col">Proposed</th>
            </tr>
          </thead>
          {SECTIONS.map(({ title, keys }) => (
            <tbody key={title}>
              <tr>
                <th scope="colgroup" colSpan={3}>
                  {title}
                </th>
              </tr>
              {keys
                .map(field)
                .filter(
                  ({ applies }) =>
                    !applies || applies(plan.today) || applies(plan.proposed),
                )
                .map((one) => (
                  <tr key={one.key}>
                    <th scope="row">{one.label}</th>
                    {(["today", "proposed"] as const).map((side) => (
                      <Cell
                        key={side}
                        side={side}
                        field={one}
                        plan={plan}
                        dispatch={dispatch}
                      />
                    ))}
                  </tr>
                ))}
            </tbody>
          ))}
        </table>
        <button
          type="button"
          className="link"
          onClick={() => dispatch({ do: "copyCurrent" })}
        >
          Make Proposed the same as Current
        </button>
      </div>
    </section>
  );
}

interface CellProps extends Props {
  side: "today" | "proposed";
  field: Field;
}

function Cell({ side, field: one, plan, dispatch }: CellProps) {
  const setup = plan[side];
  if (one.key === "regions") {
    return <Regions side={side} plan={plan} dispatch={dispatch} />;
  }
  if (one.applies && !one.applies(setup)) {
    return <td className="unused">Not used</td>;
  }
  const differs =
    side === "proposed" && plan.today[one.key] !== plan.proposed[one.key];
  const label = `${one.label}, ${STACK_NAMES[side]}`;
  const set = (value: Setup[keyof Setup]) => {
    const part: Partial<Setup> = { [one.key]: value };
    dispatch({ do: side, part });
  };
  return (
    <td className={differs ? "differs" : undefined}>
      <Control
        id={`${side}-${one.key}`}
        {...{ label, setup, set }}
        field={one}
      />
    </td>
  );
}

interface ControlProps {
  id: string;
  label: string;
  setup: Setup;
  field: Field;
  set: (value: Setup[keyof Setup]) => void;
}

export function Control({ id, label, setup, field: one, set }: ControlProps) {
  const value = setup[one.key];
  if (one.range && typeof value === "number") {
    return (
      <NumberField
        id={id}
        label={label}
        value={value}
        {...(one.range && rangeOf(one.range, one, setup))}
        // The step suits a slider. Typing may be more exact.
        step={1}
        onCommit={set}
      />
    );
  }
  const options = one.options?.(setup) ?? [];
  return (
    <select
      id={id}
      aria-label={label}
      value={options.findIndex((option) => option.value === value)}
      onChange={(event) => {
        const option = options[Number(event.target.value)];
        if (option) set(option.value);
      }}
    >
      {options.map((option, i) => (
        <option key={option.label} value={i}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function Customers({
  load,
  dispatch,
}: {
  load: Load;
  dispatch: Dispatch<Action>;
}) {
  const update = (part: Partial<Load>) =>
    dispatch({ do: "load", load: { ...load, ...part } });
  const worldwide = load.split === "worldwide";

  return (
    <fieldset>
      <legend>Customers</legend>
      <div className="customer">
        <label htmlFor="traffic">Normal traffic</label>
        <NumberField
          id="traffic"
          label="Normal traffic, requests a second"
          value={load.traffic}
          min={1}
          max={1_000_000}
          onCommit={(traffic) => update({ traffic })}
        />
        <span>/s</span>
      </div>
      <fieldset className="split">
        <legend className="hidden">Where it comes from</legend>
        <button
          type="button"
          aria-pressed={worldwide}
          onClick={() => update({ split: "worldwide" })}
        >
          Worldwide
        </button>
        <button
          type="button"
          aria-pressed={!worldwide}
          onClick={() =>
            update({
              split: "own",
              shares: load.shares.length > 0 ? load.shares : startingShares(),
            })
          }
        >
          Your own split
        </button>
      </fieldset>
      {worldwide ? (
        <Worldwide
          onEdit={() => update({ split: "own", shares: startingShares() })}
        />
      ) : (
        <OwnSplit load={load} update={update} />
      )}
      <div className="customer">
        <label htmlFor="peak">Peak, times normal</label>
        <NumberField
          id="peak"
          label="Peak, times normal"
          value={load.peak}
          min={1}
          max={20}
          step={0.1}
          onCommit={(peak) => update({ peak })}
        />
      </div>
      <div className="customer">
        <label htmlFor="response">Average response, KB</label>
        <NumberField
          id="response"
          label="Average response, KB"
          value={load.responseKb}
          min={1}
          max={10_000}
          onCommit={(responseKb) => update({ responseKb })}
        />
      </div>
    </fieldset>
  );
}

/** Shown first in Worldwide, the rest as a count. */
const LARGEST = 8;

function Worldwide({ onEdit }: { onEdit: () => void }) {
  const shares = worldwideShares();
  return (
    <div className="countries">
      <p className="quiet">Each country's share follows its internet users.</p>
      <table>
        <thead>
          <tr>
            <th scope="col">Country</th>
            <th scope="col" className="num">
              Share
            </th>
          </tr>
        </thead>
        <tbody>
          {shares.slice(0, LARGEST).map(({ country, share }) => (
            <tr key={country}>
              <th scope="row">{COUNTRIES[country].name}</th>
              <td className="num">{percentOf(share)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="customer">
        <span>and {shares.length - LARGEST} more countries</span>
        <button type="button" className="link" onClick={onEdit}>
          Edit shares
        </button>
      </div>
      <p className="quiet">
        {WORLDWIDE_SOURCE}. China and Russia are left out.
      </p>
    </div>
  );
}

const percentOf = (share: number) =>
  `${share.toLocaleString("en", { maximumFractionDigits: 1 })}%`;

/**
 * Worldwide's shares as a start for editing: countries with 1% or more,
 * rounded, with the rounding given to the largest so they add up to 100.
 */
function startingShares(): Share[] {
  const kept = worldwideShares().filter(({ share }) => share >= 1);
  const total = kept.reduce((sum, { share }) => sum + share, 0);
  const rounded = kept.map(({ country, share }) => ({
    country,
    share: Math.round((share / total) * 1000) / 10,
  }));
  const sum = rounded.reduce((all, { share }) => all + share, 0);
  const [first] = rounded;
  if (first) first.share = Math.round((first.share + 100 - sum) * 10) / 10;
  return rounded;
}

function OwnSplit({
  load,
  update,
}: {
  load: Load;
  update: (part: Partial<Load>) => void;
}) {
  const { shares } = load;
  const add = useRef<HTMLSelectElement>(null);
  const total = shares.reduce((sum, { share }) => sum + share, 0);
  const replace = (index: number, part: Partial<Share>) =>
    update({
      shares: shares.map((one, i) => (i === index ? { ...one, ...part } : one)),
    });
  const unused = (current?: CountryId) =>
    COUNTRY_IDS.filter(
      (id) => id === current || !shares.some((one) => one.country === id),
    );
  const left = Math.round((100 - total) * 10) / 10;

  return (
    <div className="countries">
      {shares.map(({ country, share }, i) => (
        // By place, not country, so changing the country keeps focus here.
        <div className="customer" key={i}>
          <select
            aria-label={`Country ${i + 1}`}
            value={country}
            onChange={(event) =>
              replace(i, { country: event.target.value as CountryId })
            }
          >
            {unused(country).map((id) => (
              <option key={id} value={id}>
                {COUNTRIES[id].name}
              </option>
            ))}
          </select>
          <NumberField
            id={`share-${country}`}
            label={`Share from ${COUNTRIES[country].name}, percent`}
            value={share}
            min={0}
            max={100}
            step={0.1}
            onCommit={(next) => replace(i, { share: next })}
          />
          <span>%</span>
          {shares.length > 1 && (
            <button
              type="button"
              aria-label={`Remove ${COUNTRIES[country].name}`}
              onClick={() => {
                update({ shares: shares.filter((_, other) => other !== i) });
                // The button goes with its row, so focus moves to the list's end.
                add.current?.focus();
              }}
            >
              ✕
            </button>
          )}
        </div>
      ))}
      <div className="customer total">
        <select
          ref={add}
          aria-label="Add a country"
          value=""
          onChange={(event) =>
            update({
              shares: [
                ...shares,
                { country: event.target.value as CountryId, share: 0 },
              ],
            })
          }
        >
          <option value="" disabled>
            Add a country
          </option>
          {unused().map((id) => (
            <option key={id} value={id}>
              {COUNTRIES[id].name}
            </option>
          ))}
        </select>
        <span className={left === 0 ? "sum" : "sum short"} aria-live="polite">
          {left === 0
            ? "100%"
            : `${percentOf(total)}, ${percentOf(Math.abs(left))} ${left > 0 ? "to place" : "too much"}`}
        </span>
      </div>
      {left !== 0 && (
        <p className="quiet">
          A run spreads the shares in proportion, so they count as if they added
          up to 100%.
        </p>
      )}
    </div>
  );
}

/** A stack's regions, each with its zones, and a way to add one. */
function Regions({
  side,
  plan,
  dispatch,
}: Props & { side: "today" | "proposed" }) {
  const { regions } = plan[side];
  const add = useRef<HTMLSelectElement>(null);
  const stack = STACK_NAMES[side];
  const set = (next: RegionSetup[]) =>
    dispatch({ do: side, part: { regions: next } });
  const replace = (index: number, part: Partial<RegionSetup>) =>
    set(regions.map((one, i) => (i === index ? { ...one, ...part } : one)));
  const unused = (current?: RegionId) =>
    REGION_IDS.filter(
      (id) => id === current || !regions.some((one) => one.id === id),
    );
  const differs =
    side === "proposed" &&
    JSON.stringify(plan.today.regions) !== JSON.stringify(regions);
  return (
    <td className={differs ? "where differs" : "where"}>
      <ol className="regions">
        {regions.map(({ id, zones }, i) => (
          // By place, so changing the region keeps focus here.
          <li key={`${side}-${i}`}>
            <select
              aria-label={`Region ${i + 1}, ${stack}`}
              value={id}
              onChange={(event) =>
                replace(i, { id: event.target.value as RegionId })
              }
            >
              {unused(id).map((other) => (
                <option key={other} value={other}>
                  {other}
                </option>
              ))}
            </select>
            <span className="zones">
              <NumberField
                id={`${side}-zones-${i}`}
                label={`Zones in ${id}, ${stack}`}
                value={zones}
                min={1}
                max={zonesIn(id)}
                onCommit={(next) => replace(i, { zones: next })}
              />
              <span>of {zonesIn(id)}</span>
              {regions.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove ${id}, ${stack}`}
                  onClick={() => {
                    set(regions.filter((_, other) => other !== i));
                    // The button goes with its row. With four regions, the
                    // list to add from appears only once the row is gone.
                    setTimeout(() => add.current?.focus());
                  }}
                >
                  ✕
                </button>
              )}
            </span>
          </li>
        ))}
      </ol>
      {regions.length < LIMITS.regions && (
        <select
          ref={add}
          aria-label={`Add a region, ${stack}`}
          value=""
          onChange={(event) => {
            const id = event.target.value as RegionId;
            const [main] = regions;
            set([
              ...regions,
              { id, zones: Math.min(main?.zones ?? 2, zonesIn(id)) },
            ]);
          }}
        >
          <option value="" disabled>
            Add a region
          </option>
          {unused().map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
      )}
    </td>
  );
}
