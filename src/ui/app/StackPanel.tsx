import type { Dispatch } from "react";
import { EXAMPLES } from "../../scenarios/examples.ts";
import {
  LOCATION_IDS,
  LOCATIONS,
  type LocationId,
} from "../../scenarios/places.ts";
import { change, type Load, type Setup } from "../../scenarios/setup.ts";
import { display, type Field, field, SECTIONS } from "./fields.ts";
import { NumberField } from "./NumberField.tsx";
import type { Action, Plan } from "./state.ts";

const MOST_CUSTOMERS = 5;

export const STACK_NAMES = { today: "Today", proposed: "Proposed" } as const;

interface Props {
  plan: Plan;
  dispatch: Dispatch<Action>;
}

export function StackPanel({ plan, dispatch }: Props) {
  return (
    <section className="stacks" aria-label="Stacks">
      <label className="start">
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
      <Customers load={plan.load} dispatch={dispatch} />
      <table>
        <thead>
          <tr>
            <td />
            <th scope="col">Today</th>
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
        onClick={() => dispatch({ do: "copyToday" })}
      >
        Make Proposed the same as Today
      </button>
    </section>
  );
}

interface CellProps extends Props {
  side: "today" | "proposed";
  field: Field;
}

function Cell({ side, field: one, plan, dispatch }: CellProps) {
  const setup = plan[side];
  if (one.applies && !one.applies(setup)) {
    return <td className="unused">Not used</td>;
  }
  const differs =
    side === "proposed" && plan.today[one.key] !== plan.proposed[one.key];
  const label = `${one.label}, ${STACK_NAMES[side]}`;
  const set = (value: Setup[keyof Setup]) => {
    const part: Partial<Setup> = { [one.key]: value };
    const after = display(one, change(setup, part));
    const prefix = side === "today" ? "Today: " : "";
    dispatch({ do: side, part, label: `${prefix}${one.label} ${after}` });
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
        {...one.range}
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
  const { customers } = load;
  const update = (part: Partial<Load>, label: string) =>
    dispatch({ do: "load", load: { ...load, ...part }, label });
  const replace = (index: number, part: Partial<Load["customers"][number]>) =>
    update(
      {
        customers: customers.map((one, i) =>
          i === index ? { ...one, ...part } : one,
        ),
      },
      "Customers changed",
    );
  const unused = (current?: LocationId) =>
    LOCATION_IDS.filter(
      (id) => id === current || !customers.some((one) => one.location === id),
    );
  const [spare] = unused();

  return (
    <fieldset>
      <legend>Customers</legend>
      {customers.map(({ location, rate }, i) => (
        <div className="customer" key={location}>
          <select
            aria-label={`Location ${i + 1}`}
            value={location}
            onChange={(event) =>
              replace(i, { location: event.target.value as LocationId })
            }
          >
            {unused(location).map((id) => (
              <option key={id} value={id}>
                {LOCATIONS[id].name}
              </option>
            ))}
          </select>
          <NumberField
            id={`rate-${location}`}
            label={`Requests a second from ${LOCATIONS[location].name}`}
            value={rate}
            min={1}
            max={100_000}
            onCommit={(next) => replace(i, { rate: next })}
          />
          <span>/s</span>
          {customers.length > 1 && (
            <button
              type="button"
              aria-label={`Remove ${LOCATIONS[location].name}`}
              onClick={() =>
                update(
                  { customers: customers.filter((_, other) => other !== i) },
                  `Without ${LOCATIONS[location].name}`,
                )
              }
            >
              ✕
            </button>
          )}
        </div>
      ))}
      <div className="customer">
        {spare && customers.length < MOST_CUSTOMERS && (
          <button
            type="button"
            className="link"
            onClick={() =>
              update(
                { customers: [...customers, { location: spare, rate: 100 }] },
                `With ${LOCATIONS[spare].name}`,
              )
            }
          >
            Add a location
          </button>
        )}
        <label htmlFor="peak">Peak, times normal</label>
        <NumberField
          id="peak"
          label="Peak, times normal"
          value={load.peak}
          min={1}
          max={20}
          step={0.1}
          onCommit={(peak) => update({ peak }, `Peak ${peak}×`)}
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
          onCommit={(responseKb) =>
            update({ responseKb }, `Response ${responseKb} KB`)
          }
        />
      </div>
    </fieldset>
  );
}
