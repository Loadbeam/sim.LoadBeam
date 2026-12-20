import { type Dispatch, useEffect, useRef } from "react";
import { change, type Setup } from "../../scenarios/setup.ts";
import { display, type Field, tuning } from "./fields.ts";
import { Control } from "./StackPanel.tsx";
import type { Action } from "./state.ts";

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
                const after = display(one, change(setup, part));
                const label = `${one.label} ${after}`;
                dispatch({ do: "proposed", part, label });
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
    dispatch({ do: "drop", label: `${one.label} ${display(one, setup)}` });
  };
  const latest = useRef(drop);
  latest.current = drop;
  return (
    <>
      <input
        type="range"
        aria-label={`${one.label}, tune Proposed`}
        aria-valuetext={display(one, setup)}
        {...one.range}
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
      <div id={id} popover="auto" className="help">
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
