import {
  display,
  type Field,
  rangeOf,
  tuning,
} from "@loadbeam/cockpit/fields.ts";
import type { Action } from "@loadbeam/cockpit/state.ts";
import type { Setup } from "@loadbeam/engine/scenarios/setup.ts";
import { type Dispatch, useEffect, useRef } from "react";
import { besideOpener } from "./beside.ts";
import { Control } from "./StackPanel.tsx";

interface Props {
  failure: string;
  setup: Setup;
  dispatch: Dispatch<Action>;
}

/** The settings that can change the selected failure, next to its diagram. */
export function Tuning({ failure, setup, dispatch }: Props) {
  return (
    <div className="tuning">
      {tuning(failure, setup).map((one) => (
        <div key={one.key} className="knob">
          <span className="name">
            {one.vendor ?? one.label}
            <Help field={one} />
          </span>
          {one.range ? (
            <Slider field={one} setup={setup} dispatch={dispatch} />
          ) : (
            <Control
              id={`tune-${one.key}`}
              label={`${one.label}, tune Proposed`}
              setup={setup}
              field={one}
              set={(value) => {
                const part: Partial<Setup> = { [one.key]: value };
                dispatch({ do: "proposed", part });
              }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

interface SliderProps {
  field: Field;
  setup: Setup;
  dispatch: Dispatch<Action>;
}

/** Arrow keys pressed closer together than this are one change. */
const KEYS_SETTLE_MS = 600;

function Slider({ field: one, setup, dispatch }: SliderProps) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Every way a drag can end. The browser's own "change" event is not enough: it
  // stays silent when the slider returns to where it began.
  const drop = () => {
    clearTimeout(timer.current);
    dispatch({ do: "drop" });
  };
  const latest = useRef(drop);
  latest.current = drop;
  return (
    <>
      <input
        type="range"
        aria-label={`${one.label}, tune Proposed`}
        aria-valuetext={display(one, setup)}
        {...(one.range && rangeOf(one.range, one, setup))}
        value={Number(setup[one.key])}
        onChange={(event) =>
          dispatch({
            do: "drag",
            part: { [one.key]: Number(event.target.value) },
          })
        }
        onPointerUp={drop}
        onPointerCancel={drop}
        onBlur={drop}
        onKeyDown={() => clearTimeout(timer.current)}
        onKeyUp={() => {
          clearTimeout(timer.current);
          timer.current = setTimeout(() => latest.current(), KEYS_SETTLE_MS);
        }}
      />
      <span className="value" aria-hidden="true">
        {display(one, setup)}
      </span>
    </>
  );
}

function Help({ field: one }: { field: Field }) {
  const id = `help-${one.key}`;
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        aria-label={`About ${one.label}`}
      >
        ?
      </button>
      <div
        id={id}
        popover="auto"
        className="help"
        onBeforeToggle={besideOpener}
      >
        <strong>{one.label}</strong>
        <p>{one.help}</p>
        {one.docs && (
          <a href={one.docs} target="_blank" rel="noreferrer">
            Read it at AWS
          </a>
        )}
      </div>
    </>
  );
}
